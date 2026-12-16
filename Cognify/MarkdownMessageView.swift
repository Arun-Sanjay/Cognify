//
//  MarkdownMessageView.swift
//  Cognify
//
//  Renders a reply's markdown with Apple's swift-markdown (the parser behind
//  DocC; GitHub-flavored: tables, strikethrough, task lists). Blocks become
//  SwiftUI views; inline markup becomes one AttributedString per block, so
//  text selection works across a whole paragraph.
//
//  Styled in ink: near-white text, headings by weight rather than size,
//  code (SF Mono 12.5) on a faint graphite card, tables with hairline
//  rules, no colour except links.
//
//  Two prose styles (`markdownProseStyle` in the environment, Cognify Phase
//  1, spec "Type"):
//  - `.interface`, the default: SF Pro 14. The island's conversation and
//    the guide keep it: they're small and glanceable.
//  - `.tutorProse`: New York 15 on an exact 22 pt line, for the full
//    window's conversation, where replies are read like a page (Wispr
//    Flow's sans-plus-serif warmth, in native fonts). Headings stay SF Pro
//    (the interface's voice), inline code is SF Mono a step smaller so it
//    sits in the serif's line, and paragraph gaps are half a line.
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
    /// SF Pro (island, guide) or the tutor's New York (the full window).
    @Environment(\.markdownProseStyle) private var proseStyle

    /// How formulas are drawn: pictures in the app, readable text in snapshots.
    @Environment(\.mathPromptDrawing) private var mathDrawing

    var body: some View {
        // The reply's $…$ maths, each formula one placeholder character while the Markdown is parsed.
        let maths = MarkdownMaths(markdown: markdownText, fontSize: proseStyle.mathsFontSize)
        // Parsing is fast (cmark); replies are re-parsed as they stream in.
        let document = Document(parsing: maths.markdown, options: [.disableSmartOpts])
        VStack(alignment: .leading, spacing: proseStyle.blockSpacing) {
            ForEach(Array(MarkdownSegment.segments(of: Array(document.children)).enumerated()), id: \.offset) { _, segment in
                switch segment {
                case .prose(let proseBlocks):
                    // One Text for the whole run, so a selection can cover
                    // every paragraph (selection can't cross separate Texts).
                    let prose = MarkdownProse.attributedString(for: proseBlocks, style: proseStyle)
                    let pictures = mathDrawing == .pictures ? maths.pictures(in: prose) : [:]
                    maths.text(for: prose, pictures: pictures)
                        .markdownProseLineSpacing(proseStyle, tallestFormulaHeight: pictures.values.map(\.image.size.height).max() ?? 0)
                        .fixedSize(horizontal: false, vertical: true)
                case .block(let block):
                    MarkdownBlockView(block: block)
                }
            }
        }
        .font(proseStyle.bodyFont)
        .foregroundStyle(CognifyDesign.Palette.primaryText)
        // Links in Violet, the one accent. The AccentColor asset makes them
        // Violet too; this keeps them on the token in views drawn without the
        // app's asset catalog (snapshots, previews).
        .tint(CognifyDesign.Palette.accent)
        .textSelection(.enabled)
        .task(id: maths.formulas) {
            if mathDrawing == .pictures { MathFormulaRenderer.shared.request(maths.formulas) }
        }
        // A citation chip is a cite: link; no app opens those, so they're handled here.
        .environment(\.openURL, OpenURLAction { url in
            guard let citation = MaterialCitation(url: url) else { return .systemAction }
            openMaterialCitation?(citation)
            return .handled
        })
    }
}

// MARK: - Maths

/// A reply's maths ($x^2$, $$…$$, \\(…\\)), drawn as maths inside its prose:
/// each formula is a picture from MathFormulaRenderer, on the baseline and in
/// the text's colour, and reads as plain text (x², a/b) until its picture is
/// ready. Code keeps its dollar signs; a quote's or a table's maths is
/// readable text, because those are drawn by views of their own.
struct MarkdownMaths {
    /// The reply with every formula in its prose replaced by one placeholder character.
    let markdown: String
    let formulas: [MathFormulaKey]

    init(markdown source: String, fontSize: Double) {
        guard source.contains("$") || source.contains("\\(") || source.contains("\\[") else {
            markdown = source
            formulas = []
            return
        }
        var formulas: [MathFormulaKey] = []
        var result: [String] = []
        var proseLines: [String] = []
        var openFence: String?
        func flushProse() {
            guard !proseLines.isEmpty else { return }
            let prose = proseLines.joined(separator: "\n").filter { !MathPromptParagraph.isPlaceholder($0) }
            proseLines = []
            result.append(MathPromptTokenizer.tokens(in: prose).map { token in
                let (latex, isDisplay): (String, Bool)
                switch token {
                case .text(let text): return text
                case .inlineFormula(let formula): (latex, isDisplay) = (formula, false)
                case .displayFormula(let formula): (latex, isDisplay) = (formula, true)
                }
                // Out of placeholders (thousands of formulas): readable text.
                guard formulas.count < Self.maximumFormulas else { return MathAnswerReadableText.readable(fromLatex: latex) }
                formulas.append(MathFormulaKey(latex: latex, isDisplay: isDisplay, fontSize: fontSize))
                return String(MathPromptParagraph.placeholder(for: formulas.count - 1))
            }.joined())
        }
        for line in source.components(separatedBy: "\n") {
            let trimmedLine = line.trimmingCharacters(in: .whitespaces)
            let fence = ["```", "~~~"].first { trimmedLine.hasPrefix($0) }
            if openFence != nil || fence != nil {
                flushProse()
                result.append(line)
                if openFence == nil { openFence = fence } else if fence == openFence { openFence = nil }
            } else if trimmedLine.hasPrefix("|") || trimmedLine.hasPrefix(">") {
                flushProse()
                result.append(MathAnswerReadableText.readable(fromMarkdownWithMath: line))
            } else {
                proseLines.append(line)
            }
        }
        flushProse()
        markdown = result.joined(separator: "\n")
        self.formulas = formulas
    }

    private static let maximumFormulas = Int(MathPromptParagraph.lastPlaceholder - MathPromptParagraph.firstPlaceholder)

    private func formula(for character: Character) -> MathFormulaKey? {
        guard MathPromptParagraph.isPlaceholder(character), let scalar = character.unicodeScalars.first else { return nil }
        let index = Int(scalar.value - MathPromptParagraph.firstPlaceholder)
        return index < formulas.count ? formulas[index] : nil
    }

    /// The pictures ready so far for the formulas in some prose. Each comes in on its own, so a streaming reply never waits.
    @MainActor
    func pictures(in prose: AttributedString) -> [MathFormulaKey: MathFormulaPicture] {
        guard !formulas.isEmpty else { return [:] }
        let drawn = MathFormulaRenderer.shared.pictures
        var found: [MathFormulaKey: MathFormulaPicture] = [:]
        for character in prose.characters {
            if let key = formula(for: character) { found[key] = drawn[key] }
        }
        return found
    }

    /// One Text (so a selection still covers it all) with the formulas in their places.
    func text(for prose: AttributedString, pictures: [MathFormulaKey: MathFormulaPicture]) -> SwiftUI.Text {
        guard !formulas.isEmpty else { return Text(prose) }
        var text = Text(verbatim: "")
        var start = prose.startIndex
        var index = prose.startIndex
        while index < prose.endIndex {
            let next = prose.characters.index(after: index)
            if let key = formula(for: prose.characters[index]) {
                if start < index { text = Text("\(text)\(Text(AttributedString(prose[start..<index])))") }
                if let picture = pictures[key] {
                    let image = Image(nsImage: picture.image).renderingMode(.template)
                    text = Text("\(text)\(Text(image).baselineOffset(-picture.depth))")
                } else {
                    // In the style of the words around it (bold, a heading).
                    var readable = AttributedString(MathAnswerReadableText.readable(fromLatex: key.latex))
                    readable.mergeAttributes(AttributedString(prose[index..<next]).runs.first?.attributes ?? AttributeContainer())
                    text = Text("\(text)\(Text(readable))")
                }
                start = next
            }
            index = next
        }
        if start < prose.endIndex { text = Text("\(text)\(Text(AttributedString(prose[start..<prose.endIndex])))") }
        return text
    }
}

// MARK: - Prose Style

/// How a reply's prose is set: SF Pro for the island's glanceable
/// conversation, New York 15/22 for reading in the full window.
enum MarkdownProseStyle: Equatable {
    /// SF Pro 14 with 3 pt between lines (the island, the guide's answers).
    case interface
    /// New York 15 on an exact 22 pt line (the full window's conversation).
    case tutorProse

    var bodyFont: Font {
        switch self {
        case .interface: CognifyDesign.Typography.messageBody
        case .tutorProse: CognifyDesign.Typography.tutorProse
        }
    }

    /// Maths beside this prose, a little larger than its letters (MathPromptStyle.mathScale), to the half point.
    var mathsFontSize: Double {
        switch self {
        case .interface: 15.5
        case .tutorProse: 16.5
        }
    }

    /// Between a prose run and a block view (code, table, quote).
    var blockSpacing: CGFloat {
        switch self {
        case .interface: 10
        case .tutorProse: 14
        }
    }

    /// The empty line between paragraphs (and before a heading), in points.
    func paragraphGapHeight(beforeHeading: Bool) -> CGFloat {
        switch self {
        case .interface: beforeHeading ? 12 : 7
        case .tutorProse: beforeHeading ? 16 : 11
        }
    }

    /// Headings by weight, a step up in size: SF Pro in both styles, so
    /// the tutor's serif prose sits under the interface's own voice.
    func headingFont(level: Int) -> Font {
        switch (self, level) {
        case (.interface, 1): .system(size: 18, weight: .semibold)
        case (.interface, 2): .system(size: 16, weight: .semibold)
        case (.interface, _): .system(size: 14, weight: .semibold)
        case (.tutorProse, 1): .system(size: 19, weight: .semibold)
        case (.tutorProse, 2): .system(size: 17, weight: .semibold)
        case (.tutorProse, _): .system(size: 15, weight: .semibold)
        }
    }

    /// List markers ("1.", "•"): the body font with monospaced digits, so
    /// items 1 to 9 start at the same place (New York's digits are proportional).
    var listMarkerFont: Font {
        bodyFont.monospacedDigit()
    }

    /// Inline code: nil inherits the body font's monospaced form (SF Pro's
    /// is the right size); in New York's line, SF Mono 13.5 matches the
    /// serif's x-height instead of towering over it.
    var inlineCodeFont: Font? {
        switch self {
        case .interface: nil
        case .tutorProse: .system(size: 13.5, design: .monospaced)
        }
    }
}

private struct MarkdownProseStyleKey: EnvironmentKey {
    static let defaultValue = MarkdownProseStyle.interface
}

extension EnvironmentValues {
    /// How replies' prose is set below this point (`.interface` unless a view says otherwise).
    var markdownProseStyle: MarkdownProseStyle {
        get { self[MarkdownProseStyleKey.self] }
        set { self[MarkdownProseStyleKey.self] = newValue }
    }
}

extension View {
    /// The line spacing of a style's prose: 3 pt more than the font's own
    /// (SF Pro), or an exact 22 pt line (New York), which holds whatever the
    /// font's leading so the rhythm is the spec's.
    @ViewBuilder
    func markdownProseLineSpacing(_ proseStyle: MarkdownProseStyle, tallestFormulaHeight: CGFloat = 0) -> some View {
        switch proseStyle {
        case .interface: lineSpacing(3)
        // A fraction is taller than the line: it needs lines that can grow.
        case .tutorProse where tallestFormulaHeight > CognifyDesign.Typography.tutorProseLineHeight - 2: lineSpacing(4)
        case .tutorProse: lineHeight(.exact(points: CognifyDesign.Typography.tutorProseLineHeight))
        }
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

    static func attributedString(for blocks: [Markup], style: MarkdownProseStyle = .interface) -> AttributedString {
        var result = AttributedString()
        for (blockIndex, block) in blocks.enumerated() {
            if blockIndex > 0 { result += gap(height: style.paragraphGapHeight(beforeHeading: block is Heading), style: style) }
            result += attributedString(forBlock: block, indentLevel: 0, style: style)
        }
        return result
    }

    /// Ends the line, then an empty line `height` points tall. In the tutor's
    /// exact-height lines, the empty line carries its own exact height (a
    /// paragraph attribute: it's a paragraph of its own), else it would be a
    /// whole 22 pt line.
    private static func gap(height: CGFloat, style: MarkdownProseStyle) -> AttributedString {
        var emptyLine = AttributedString("\n")
        emptyLine.font = .system(size: height)
        if style == .tutorProse {
            emptyLine.lineHeight = .exact(points: height)
        }
        return AttributedString("\n") + emptyLine
    }

    private static func attributedString(forBlock block: Markup, indentLevel: Int, style: MarkdownProseStyle) -> AttributedString {
        switch block {
        case let heading as Heading:
            var headingText = MarkdownInline.attributedString(for: heading, style: style)
            headingText.font = style.headingFont(level: heading.level)
            return headingText
        case let unorderedList as UnorderedList:
            return attributedString(forListItems: Array(unorderedList.listItems), numberedFrom: nil, indentLevel: indentLevel, style: style)
        case let orderedList as OrderedList:
            return attributedString(forListItems: Array(orderedList.listItems), numberedFrom: Int(orderedList.startIndex), indentLevel: indentLevel, style: style)
        default:
            return MarkdownInline.attributedString(for: block, style: style)
        }
    }

    private static func attributedString(forListItems listItems: [ListItem], numberedFrom: Int?, indentLevel: Int, style: MarkdownProseStyle) -> AttributedString {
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
            marker.font = style.listMarkerFont
            result += marker
            for (childIndex, child) in listItem.children.enumerated() {
                if childIndex > 0 { result += AttributedString("\n") }
                if child is ListItemContainer {
                    result += attributedString(forBlock: child, indentLevel: indentLevel + 1, style: style)
                } else {
                    if childIndex > 0 { result += AttributedString(indent + "    ") }
                    result += attributedString(forBlock: child, indentLevel: indentLevel + 1, style: style)
                }
            }
        }
        return result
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

    @Environment(\.markdownProseStyle) private var proseStyle

    var body: some View {
        switch block {
        case let paragraph as Paragraph:
            paragraphText(MarkdownInline.attributedString(for: paragraph, style: proseStyle))

        case let heading as Heading:
            paragraphText(MarkdownInline.attributedString(for: heading, style: proseStyle))
                .font(proseStyle.headingFont(level: heading.level))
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
            .markdownProseLineSpacing(proseStyle)
            .fixedSize(horizontal: false, vertical: true)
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

            // A scroll view only when a line is wider than the reply: short code
            // then doesn't catch the scroll wheel (and draws offscreen too).
            ViewThatFits(in: .horizontal) {
                codeText
                ScrollView(.horizontal, showsIndicators: false) {
                    codeText
                }
            }
        }
        .background(cardShape.fill(CognifyDesign.Palette.codeBlockBackground))
        .overlay(cardShape.strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
    }

    /// SF Mono 12.5, whichever prose style the reply is in.
    private var codeText: some View {
        Text(code.trimmingCharacters(in: .newlines))
            .font(CognifyDesign.Typography.code)
            .foregroundStyle(CognifyDesign.Palette.primaryText)
            .lineSpacing(2)
            .fixedSize()
            .padding(.horizontal, 12)
            .padding(.top, 6)
            .padding(.bottom, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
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

    @Environment(\.markdownProseStyle) private var proseStyle

    var body: some View {
        // A scroll view only when the table is wider than the reply (as for code).
        ViewThatFits(in: .horizontal) {
            tableGrid
            ScrollView(.horizontal, showsIndicators: false) {
                tableGrid
            }
        }
    }

    private var tableGrid: some View {
        let headerCells = Array(table.head.cells)
        let bodyRows = Array(table.body.rows).map { Array($0.cells) }
        let alignments = table.columnAlignments

        return Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 7) {
            GridRow {
                ForEach(Array(headerCells.enumerated()), id: \.offset) { columnIndex, cell in
                    Text(MarkdownInline.attributedString(for: cell, style: proseStyle))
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
                        Text(MarkdownInline.attributedString(for: cell, style: proseStyle))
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
    static func attributedString(for container: Markup, style: MarkdownProseStyle = .interface) -> AttributedString {
        var result = AttributedString()
        for child in container.children {
            result.append(attributedString(forInline: child, style: style))
        }
        return result
    }

    private static func attributedString(forInline markup: Markup, style: MarkdownProseStyle) -> AttributedString {
        switch markup {
        case let text as Markdown.Text:
            return AttributedString(text.string)
        case is SoftBreak:
            return AttributedString(" ")
        case is LineBreak:
            return AttributedString("\n")
        case let strong as Strong:
            return adding(.stronglyEmphasized, to: attributedString(for: strong, style: style))
        case let emphasis as Emphasis:
            return adding(.emphasized, to: attributedString(for: emphasis, style: style))
        case let strikethrough as Strikethrough:
            return adding(.strikethrough, to: attributedString(for: strikethrough, style: style))
        case let inlineCode as InlineCode:
            var code = AttributedString(inlineCode.code)
            code.inlinePresentationIntent = .code
            if let inlineCodeFont = style.inlineCodeFont { code.font = inlineCodeFont }
            code.backgroundColor = Color.white.opacity(0.08)
            return code
        case let link as Markdown.Link:
            if let destination = link.destination,
               let citation = MaterialCitation(destination: destination, label: link.plainText.trimmingCharacters(in: .whitespaces)) {
                return citationChip(for: citation)
            }
            var linkText = attributedString(for: link, style: style)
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
            if markup.childCount > 0 { return attributedString(for: markup, style: style) }
            return AttributedString(markup.format())
        }
    }

    /// A citation as a small graphite chip in the line: smaller, dimmer text on
    /// a faint fill, never broken across lines, clickable (a cite: link).
    /// Silver, not the Violet accent: many chips in a paragraph would read as
    /// a page of buttons.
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
