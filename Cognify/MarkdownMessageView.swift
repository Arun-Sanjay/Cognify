//
//  MarkdownMessageView.swift
//  Cognify
//
//  Renders a reply's markdown with Apple's swift-markdown (the parser behind
//  DocC; GitHub-flavored: tables, strikethrough, task lists). Blocks become
//  SwiftUI views; inline markup becomes one AttributedString per block, so
//  text selection works across a whole paragraph.
//
//  Styled in Pro Black: silver text, headings by weight rather than size,
//  code on a faint graphite card, tables with hairline rules, no color
//  except links.
//
//  Citations (Phase 6): an answer drawn from a project's materials cites
//  them as markdown links, `[Kurose & Ross, p. 245](cite:m3?page=245)`. They
//  show as small graphite chips inside the text (so a selection still covers
//  the whole paragraph), and clicking one opens the material at that page
//  (MaterialViewerWindow), through `openMaterialCitation` from the view
//  that knows the chat's project.
//

import AppKit
import Markdown
import SwiftUI

struct MarkdownMessageView: View {
    let markdownText: String

    /// Opens a citation chip's material; nil where nothing can open it (the chip still shows).
    @Environment(\.openMaterialCitation) private var openMaterialCitation

    var body: some View {
        // Parsing is fast (cmark); replies are re-parsed as they stream in.
        let document = Document(parsing: markdownText, options: [.disableSmartOpts])
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(MarkdownSegment.segments(of: Array(document.children)).enumerated()), id: \.offset) { _, segment in
                switch segment {
                case .prose(let proseBlocks):
                    // One Text for the whole run, so a selection can cover
                    // every paragraph (selection can't cross separate Texts).
                    Text(MarkdownProse.attributedString(for: proseBlocks))
                        .lineSpacing(3)
                        .fixedSize(horizontal: false, vertical: true)
                case .block(let block):
                    MarkdownBlockView(block: block)
                }
            }
        }
        .font(CognifyDesign.Typography.messageBody)
        .foregroundStyle(CognifyDesign.Palette.primaryText)
        .textSelection(.enabled)
        // A citation chip is a cite: link; no app opens those, so they're handled here.
        .environment(\.openURL, OpenURLAction { url in
            guard let citation = MaterialCitation(url: url) else { return .systemAction }
            openMaterialCitation?(citation)
            return .handled
        })
    }
}

// MARK: - Citations

/// A citation of a project's material: `cite:m3?page=245`, with the link's text as its label.
struct MaterialCitation: Equatable {
    static let urlScheme = "cite"

    /// "m3": the material in the chat's project.
    let materialID: String
    /// The page, slide or section number; nil when the citation names none (the start).
    let pageNumber: Int?
    /// "Kurose & Ross, p. 245".
    let label: String

    init(materialID: String, pageNumber: Int?, label: String) {
        self.materialID = materialID
        self.pageNumber = pageNumber
        self.label = label
    }

    /// From a link's target ("cite:m3?page=245"); nil for any other link.
    init?(destination: String, label: String) {
        guard let components = URLComponents(string: destination),
              components.scheme?.lowercased() == Self.urlScheme else { return nil }
        let materialID = components.path.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        guard !materialID.isEmpty else { return nil }
        self.materialID = materialID
        pageNumber = components.queryItems?.first { $0.name == "page" }?.value.flatMap { Int($0) }
        self.label = label
    }

    /// From a clicked chip (its link carries the label too, so the viewer can title itself).
    init?(url: URL) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let label = components.queryItems?.first { $0.name == "label" }?.value ?? ""
        self.init(destination: url.absoluteString, label: label)
    }

    /// The chip's link: the citation plus its label.
    var url: URL? {
        var components = URLComponents()
        components.scheme = Self.urlScheme
        components.path = materialID
        var queryItems: [URLQueryItem] = []
        if let pageNumber { queryItems.append(URLQueryItem(name: "page", value: String(pageNumber))) }
        if !label.isEmpty { queryItems.append(URLQueryItem(name: "label", value: label)) }
        components.queryItems = queryItems.isEmpty ? nil : queryItems
        return components.url
    }
}

private struct OpenMaterialCitationKey: EnvironmentKey {
    static let defaultValue: ((MaterialCitation) -> Void)? = nil
}

extension EnvironmentValues {
    /// Set by the conversation (which knows the chat's project): opens a citation chip's material at its page.
    var openMaterialCitation: ((MaterialCitation) -> Void)? {
        get { self[OpenMaterialCitationKey.self] }
        set { self[OpenMaterialCitationKey.self] = newValue }
    }
}

extension View {
    /// cite: links anywhere inside open their material (a reply's chips, and
    /// links in text rendered elsewhere, like a guide step's answer); every
    /// other link opens as usual. No app opens cite: links, so without this a
    /// click on one would only get an error from macOS.
    func opensMaterialCitations(_ openCitation: @escaping (MaterialCitation) -> Void) -> some View {
        self
            .environment(\.openMaterialCitation, openCitation)
            .environment(\.openURL, OpenURLAction { url in
                guard let citation = MaterialCitation(url: url) else { return .systemAction }
                openCitation(citation)
                return .handled
            })
    }
}

/// A reply split into runs of prose (paragraphs, headings, plain lists),
/// each drawn as one selectable Text, and blocks that need their own view
/// (code, tables, quotes, rules).
private enum MarkdownSegment {
    case prose([Markup])
    case block(Markup)

    static func segments(of blocks: [Markup]) -> [MarkdownSegment] {
        var segments: [MarkdownSegment] = []
        var proseRun: [Markup] = []
        for block in blocks {
            if MarkdownProse.isProse(block) {
                proseRun.append(block)
            } else {
                if !proseRun.isEmpty { segments.append(.prose(proseRun)) }
                proseRun = []
                segments.append(.block(block))
            }
        }
        if !proseRun.isEmpty { segments.append(.prose(proseRun)) }
        return segments
    }
}

/// Prose blocks as one AttributedString. Paragraph gaps are a blank line in
/// a small font (about the 10 pt the block views use); list markers are
/// dimmed and nested lists indented.
enum MarkdownProse {
    static func isProse(_ block: Markup) -> Bool {
        switch block {
        case is Paragraph, is Heading:
            return true
        case let list as ListItemContainer:
            return list.listItems.allSatisfy { listItem in listItem.children.allSatisfy(isProse) }
        default:
            return false
        }
    }

    static func attributedString(for blocks: [Markup]) -> AttributedString {
        var result = AttributedString()
        for (blockIndex, block) in blocks.enumerated() {
            if blockIndex > 0 { result += gap(height: block is Heading ? 12 : 7) }
            result += attributedString(forBlock: block, indentLevel: 0)
        }
        return result
    }

    /// Ends the line, then an empty line `height` points tall.
    private static func gap(height: CGFloat) -> AttributedString {
        var emptyLine = AttributedString("\n")
        emptyLine.font = .system(size: height)
        return AttributedString("\n") + emptyLine
    }

    private static func attributedString(forBlock block: Markup, indentLevel: Int) -> AttributedString {
        switch block {
        case let heading as Heading:
            var headingText = MarkdownInline.attributedString(for: heading)
            headingText.font = headingFont(level: heading.level)
            return headingText
        case let unorderedList as UnorderedList:
            return attributedString(forListItems: Array(unorderedList.listItems), numberedFrom: nil, indentLevel: indentLevel)
        case let orderedList as OrderedList:
            return attributedString(forListItems: Array(orderedList.listItems), numberedFrom: Int(orderedList.startIndex), indentLevel: indentLevel)
        default:
            return MarkdownInline.attributedString(for: block)
        }
    }

    private static func attributedString(forListItems listItems: [ListItem], numberedFrom: Int?, indentLevel: Int) -> AttributedString {
        let indent = String(repeating: "    ", count: indentLevel)
        var result = AttributedString()
        for (itemIndex, listItem) in listItems.enumerated() {
            if itemIndex > 0 { result += AttributedString("\n") }
            let markerText: String = if let checkbox = listItem.checkbox {
                checkbox == .checked ? "☑" : "☐"
            } else if let numberedFrom {
                "\(numberedFrom + itemIndex)."
            } else {
                "•"
            }
            var marker = AttributedString(indent + markerText + "  ")
            marker.foregroundColor = CognifyDesign.Palette.secondaryText
            result += marker
            for (childIndex, child) in listItem.children.enumerated() {
                if childIndex > 0 { result += AttributedString("\n") }
                if child is ListItemContainer {
                    result += attributedString(forBlock: child, indentLevel: indentLevel + 1)
                } else {
                    if childIndex > 0 { result += AttributedString(indent + "    ") }
                    result += attributedString(forBlock: child, indentLevel: indentLevel + 1)
                }
            }
        }
        return result
    }

    static func headingFont(level: Int) -> Font {
        switch level {
        case 1: .system(size: 18, weight: .semibold)
        case 2: .system(size: 16, weight: .semibold)
        default: .system(size: 14, weight: .semibold)
        }
    }
}

private struct MarkdownBlockStack: View {
    let blocks: [Markup]
    var spacing: CGFloat = 10

    var body: some View {
        VStack(alignment: .leading, spacing: spacing) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                MarkdownBlockView(block: block)
            }
        }
    }
}

private struct MarkdownBlockView: View {
    let block: Markup

    var body: some View {
        switch block {
        case let paragraph as Paragraph:
            paragraphText(MarkdownInline.attributedString(for: paragraph))

        case let heading as Heading:
            paragraphText(MarkdownInline.attributedString(for: heading))
                .font(Self.headingFont(level: heading.level))
                .padding(.top, heading.level <= 2 ? 4 : 2)

        case let unorderedList as UnorderedList:
            MarkdownListView(items: Array(unorderedList.listItems), numberedFrom: nil)

        case let orderedList as OrderedList:
            MarkdownListView(items: Array(orderedList.listItems), numberedFrom: Int(orderedList.startIndex))

        case let codeBlock as CodeBlock:
            MarkdownCodeBlockView(code: codeBlock.code, language: codeBlock.language)

        case let blockQuote as BlockQuote:
            HStack(alignment: .top, spacing: 10) {
                Capsule()
                    .fill(Color.white.opacity(0.18))
                    .frame(width: 3)
                MarkdownBlockStack(blocks: Array(blockQuote.children), spacing: 6)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
            }
            .fixedSize(horizontal: false, vertical: true)

        case let table as Markdown.Table:
            MarkdownTableView(table: table)

        case is ThematicBreak:
            Rectangle()
                .fill(CognifyDesign.Palette.hoverRim)
                .frame(height: 1)
                .padding(.vertical, 4)

        case let htmlBlock as HTMLBlock:
            paragraphText(AttributedString(htmlBlock.rawHTML.trimmingCharacters(in: .newlines)))

        default:
            paragraphText(AttributedString(block.format()))
        }
    }

    private func paragraphText(_ attributedText: AttributedString) -> some View {
        Text(attributedText)
            .lineSpacing(3)
            .fixedSize(horizontal: false, vertical: true)
    }

    private static func headingFont(level: Int) -> Font {
        switch level {
        case 1: .system(size: 18, weight: .semibold)
        case 2: .system(size: 16, weight: .semibold)
        default: .system(size: 14, weight: .semibold)
        }
    }
}

// MARK: - Lists

private struct MarkdownListView: View {
    let items: [ListItem]
    /// nil for bullets.
    let numberedFrom: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            ForEach(Array(items.enumerated()), id: \.offset) { itemIndex, item in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    marker(for: item, at: itemIndex)
                        .frame(minWidth: 14, alignment: .trailing)
                    MarkdownBlockStack(blocks: Array(item.children), spacing: 5)
                }
            }
        }
    }

    @ViewBuilder
    private func marker(for item: ListItem, at itemIndex: Int) -> some View {
        if let checkbox = item.checkbox {
            Image(systemName: checkbox == .checked ? "checkmark.square.fill" : "square")
                .font(.system(size: 12))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
        } else if let numberedFrom {
            Text("\(numberedFrom + itemIndex).")
                .monospacedDigit()
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
        } else {
            Text("•")
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
        }
    }
}

// MARK: - Code

private struct MarkdownCodeBlockView: View {
    let code: String
    let language: String?

    @State private var isHovered = false
    @State private var didCopy = false

    private var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: 10, style: .continuous)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language?.isEmpty == false ? language! : "code")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                Spacer()
                Button(action: saveToFile) {
                    Label("Save…", systemImage: "square.and.arrow.down")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                }
                .buttonStyle(.plain)
                .help("Save as a file")
                .opacity(isHovered ? 1 : 0)
                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(code.trimmingCharacters(in: .newlines), forType: .string)
                    didCopy = true
                    Task {
                        try? await Task.sleep(nanoseconds: 1_200_000_000)
                        didCopy = false
                    }
                } label: {
                    Label(didCopy ? "Copied" : "Copy", systemImage: didCopy ? "checkmark" : "doc.on.doc")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                }
                .buttonStyle(.plain)
                .opacity(isHovered || didCopy ? 1 : 0)
            }
            .padding(.horizontal, 12)
            .padding(.top, 8)

            ScrollView(.horizontal, showsIndicators: false) {
                Text(code.trimmingCharacters(in: .newlines))
                    .font(CognifyDesign.Typography.code)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .lineSpacing(2)
                    .fixedSize()
                    .padding(.horizontal, 12)
                    .padding(.top, 6)
                    .padding(.bottom, 10)
            }
        }
        .background(cardShape.fill(CognifyDesign.Palette.codeBlockBackground))
        .overlay(cardShape.strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
    }

    /// Claude can't write files, so this is how a generated file (a README,
    /// a script) gets saved: the user picks where. Saving activates Cognify,
    /// since the save sheet needs focus (the island otherwise never takes it).
    private func saveToFile() {
        let savePanel = NSSavePanel()
        savePanel.nameFieldStringValue = Self.suggestedFileName(forLanguage: language)
        savePanel.canCreateDirectories = true
        savePanel.isExtensionHidden = false
        savePanel.level = .popUpMenu
        NSApp.activate()
        guard savePanel.runModal() == .OK, let destinationURL = savePanel.url else { return }
        do {
            try (code.trimmingCharacters(in: .newlines) + "\n").write(to: destinationURL, atomically: true, encoding: .utf8)
        } catch {
            NSAlert(error: error).runModal()
        }
    }

    static func suggestedFileName(forLanguage language: String?) -> String {
        let fileExtensionsByLanguage: [String: String] = [
            "markdown": "md", "md": "md", "python": "py", "py": "py", "swift": "swift",
            "javascript": "js", "js": "js", "typescript": "ts", "ts": "ts", "json": "json",
            "yaml": "yml", "yml": "yml", "toml": "toml", "html": "html", "css": "css",
            "bash": "sh", "sh": "sh", "zsh": "sh", "shell": "sh", "sql": "sql", "xml": "xml",
            "csv": "csv", "ruby": "rb", "go": "go", "rust": "rs", "c": "c", "cpp": "cpp",
            "java": "java", "kotlin": "kt", "lua": "lua",
        ]
        let fileExtension = fileExtensionsByLanguage[(language ?? "").lowercased()] ?? "txt"
        return fileExtension == "md" ? "README.md" : "untitled.\(fileExtension)"
    }
}

// MARK: - Tables

private struct MarkdownTableView: View {
    let table: Markdown.Table

    var body: some View {
        let headerCells = Array(table.head.cells)
        let bodyRows = Array(table.body.rows).map { Array($0.cells) }
        let alignments = table.columnAlignments

        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 7) {
                GridRow {
                    ForEach(Array(headerCells.enumerated()), id: \.offset) { columnIndex, cell in
                        Text(MarkdownInline.attributedString(for: cell))
                            .fontWeight(.semibold)
                            .gridColumnAlignment(Self.horizontalAlignment(alignments, columnIndex))
                    }
                }
                Rectangle()
                    .fill(CognifyDesign.Palette.selectedRim)
                    .frame(height: 1)
                    .gridCellUnsizedAxes(.horizontal)
                ForEach(Array(bodyRows.enumerated()), id: \.offset) { rowIndex, rowCells in
                    GridRow {
                        ForEach(Array(rowCells.enumerated()), id: \.offset) { _, cell in
                            Text(MarkdownInline.attributedString(for: cell))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if rowIndex < bodyRows.count - 1 {
                        Rectangle()
                            .fill(CognifyDesign.Palette.hoverRim)
                            .frame(height: 1)
                            .gridCellUnsizedAxes(.horizontal)
                    }
                }
            }
            .padding(.vertical, 2)
        }
    }

    private static func horizontalAlignment(_ alignments: [Markdown.Table.ColumnAlignment?], _ columnIndex: Int) -> HorizontalAlignment {
        guard columnIndex < alignments.count, let alignment = alignments[columnIndex] else { return .leading }
        switch alignment {
        case .left: return .leading
        case .center: return .center
        case .right: return .trailing
        }
    }
}

// MARK: - Inline

/// Inline markup to an AttributedString. SwiftUI's Text renders the
/// presentation intents (bold, italic, code, strikethrough) and links.
enum MarkdownInline {
    static func attributedString(for container: Markup) -> AttributedString {
        var result = AttributedString()
        for child in container.children {
            result.append(attributedString(forInline: child))
        }
        return result
    }

    private static func attributedString(forInline markup: Markup) -> AttributedString {
        switch markup {
        case let text as Markdown.Text:
            return AttributedString(text.string)
        case is SoftBreak:
            return AttributedString(" ")
        case is LineBreak:
            return AttributedString("\n")
        case let strong as Strong:
            return adding(.stronglyEmphasized, to: attributedString(for: strong))
        case let emphasis as Emphasis:
            return adding(.emphasized, to: attributedString(for: emphasis))
        case let strikethrough as Strikethrough:
            return adding(.strikethrough, to: attributedString(for: strikethrough))
        case let inlineCode as InlineCode:
            var code = AttributedString(inlineCode.code)
            code.inlinePresentationIntent = .code
            code.backgroundColor = Color.white.opacity(0.08)
            return code
        case let link as Markdown.Link:
            if let destination = link.destination,
               let citation = MaterialCitation(destination: destination, label: link.plainText.trimmingCharacters(in: .whitespaces)) {
                return citationChip(for: citation)
            }
            var linkText = attributedString(for: link)
            if linkText.characters.isEmpty { linkText = AttributedString(link.destination ?? "") }
            if let destination = link.destination, let url = URL(string: destination) {
                linkText.link = url
            }
            return linkText
        case let image as Markdown.Image:
            // Replies don't embed images; show the alt text.
            return AttributedString(image.plainText)
        case let inlineHTML as InlineHTML:
            return AttributedString(inlineHTML.rawHTML)
        default:
            if markup.childCount > 0 { return attributedString(for: markup) }
            return AttributedString(markup.format())
        }
    }

    /// A citation as a small graphite chip in the line: smaller, dimmer text on
    /// a faint fill, never broken across lines, clickable (a cite: link).
    /// Silver, not the link blue: blue is only for unread and send.
    private static func citationChip(for citation: MaterialCitation) -> AttributedString {
        let visibleLabel = citation.label.isEmpty
            ? (citation.pageNumber.map { "source, p. \($0)" } ?? "source")
            : citation.label
        // Narrow no-break spaces pad the fill, no-break spaces keep the chip on
        // one line (a plain thin space can break, leaving a sliver of fill at a line's end).
        let narrowNoBreakSpace = "\u{202F}"
        var chip = AttributedString(narrowNoBreakSpace + visibleLabel.replacingOccurrences(of: " ", with: "\u{00A0}") + narrowNoBreakSpace)
        chip.font = .system(size: 12, weight: .medium)
        chip.foregroundColor = CognifyDesign.Palette.silver.opacity(0.78)
        chip.backgroundColor = Color.white.opacity(0.09)
        chip.link = citation.url
        return chip
    }

    private static func adding(_ intent: InlinePresentationIntent, to attributedText: AttributedString) -> AttributedString {
        var styledText = attributedText
        for run in styledText.runs {
            let existingIntent = styledText[run.range].inlinePresentationIntent ?? []
            styledText[run.range].inlinePresentationIntent = existingIntent.union(intent)
        }
        return styledText
    }
}
