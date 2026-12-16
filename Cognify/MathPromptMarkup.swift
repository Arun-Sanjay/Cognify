//
//  MathPromptMarkup.swift
//  Cognify
//
//  The plain-value half of drawing maths in native text (MathPromptView.swift
//  is the view and the renderer): a question's Markdown with $…$ maths split
//  into paragraphs, display formulas and inline formulas; what identifies one
//  formula's picture; and the pixel arithmetic that turns a photograph of a
//  formula into a mask trimmed to its ink.
//
//  The maths is found by the same rules as the field's page
//  (canvas-web/src/mathfield/promptMarkup.ts): $…$ and \(…\) inline, $$…$$
//  and \[…\] on their own line, \$ a dollar sign, `code` left alone, and a $
//  opens inline maths only by Pandoc's rule, so "costs $5 and $10" stays text.
//  Paragraphs are split at blank lines; a single line break is kept. Inside a
//  paragraph the text is inline Markdown (bold, italics, code), parsed once
//  with each formula held by a placeholder character, so **bold** can run
//  across a formula.
//
//  Foundation only, so tools/swift-checks/MathPromptChecks.swift checks it
//  (with MathAnswerFieldProtocol.swift, which holds the formula's key and
//  the page's renderMath messages) without the rest of the app.
//

import Foundation

// MARK: - The Document

/// A question (or any Markdown with maths) split into what's drawn as text and what's drawn as maths.
struct MathPromptDocument: Equatable {
    var blocks: [MathPromptBlock]

    /// Every formula, in reading order, with whether it's drawn in display style.
    var formulas: [(latex: String, isDisplay: Bool)] {
        blocks.flatMap { block -> [(latex: String, isDisplay: Bool)] in
            switch block {
            case .paragraph(let paragraph): paragraph.formulas.map { ($0, false) }
            case .displayFormula(let latex): [(latex, true)]
            }
        }
    }

    var isEmpty: Bool { blocks.isEmpty }

    /// One formula on its own, in display style (an mcq choice is LaTeX, not Markdown).
    static func formula(latex: String) -> MathPromptDocument {
        let trimmed = latex.trimmingCharacters(in: .whitespacesAndNewlines)
        return MathPromptDocument(blocks: trimmed.isEmpty ? [] : [.displayFormula(trimmed)])
    }

    /// Splits Markdown with maths into paragraphs and display formulas.
    static func parse(markdown: String) -> MathPromptDocument {
        // Placeholder characters are the parser's own: any already in the text go.
        let source = markdown
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .filter { !MathPromptParagraph.isPlaceholder($0) }
        var builder = MathPromptBlockBuilder()
        for token in MathPromptTokenizer.tokens(in: source) {
            switch token {
            case .text(let text): builder.addText(text)
            case .inlineFormula(let latex): builder.addInlineFormula(latex)
            case .displayFormula(let latex): builder.addDisplayFormula(latex)
            }
        }
        return MathPromptDocument(blocks: builder.finish())
    }
}

enum MathPromptBlock: Equatable {
    case paragraph(MathPromptParagraph)
    /// $$…$$ or \[…\]: on its own line.
    case displayFormula(String)
}

/// A paragraph: inline Markdown with each inline formula replaced by one placeholder character.
struct MathPromptParagraph: Equatable {
    /// Inline Markdown; formula `n` is the character U+E000 + n.
    var markdown: String
    var formulas: [String]

    static let firstPlaceholder: UInt32 = 0xE000
    /// The Basic Multilingual Plane's private use area: far more formulas than a paragraph has.
    static let lastPlaceholder: UInt32 = 0xF8FF

    static func placeholder(for index: Int) -> Character {
        Character(Unicode.Scalar(firstPlaceholder + UInt32(index))!)
    }

    static func isPlaceholder(_ character: Character) -> Bool {
        guard character.unicodeScalars.count == 1, let scalar = character.unicodeScalars.first else { return false }
        return scalar.value >= firstPlaceholder && scalar.value <= lastPlaceholder
    }

    /// The formula a placeholder stands for, or nil for any other character.
    func formulaIndex(of character: Character) -> Int? {
        guard Self.isPlaceholder(character), let scalar = character.unicodeScalars.first else { return nil }
        let index = Int(scalar.value - Self.firstPlaceholder)
        return index < formulas.count ? index : nil
    }

    /// The paragraph as styled text and formulas, in order. Text keeps its
    /// Markdown styling (parsed once, across the formulas); unparseable
    /// Markdown is kept as it was typed.
    func pieces() -> [MathPromptPiece] {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        let attributed = (try? AttributedString(markdown: markdown, options: options)) ?? AttributedString(markdown)
        var pieces: [MathPromptPiece] = []
        var textStart = attributed.startIndex
        var index = attributed.startIndex
        while index < attributed.endIndex {
            let next = attributed.characters.index(after: index)
            if let formulaIndex = formulaIndex(of: attributed.characters[index]) {
                if textStart < index { pieces.append(.text(AttributedString(attributed[textStart..<index]))) }
                pieces.append(.formula(formulas[formulaIndex]))
                textStart = next
            }
            index = next
        }
        if textStart < attributed.endIndex { pieces.append(.text(AttributedString(attributed[textStart..<attributed.endIndex]))) }
        return pieces
    }
}

enum MathPromptPiece: Equatable {
    case text(AttributedString)
    /// Inline LaTeX.
    case formula(String)
}

/// Builds blocks from the tokens: text and inline formulas gather into a
/// paragraph until a blank line or a display formula ends it.
private struct MathPromptBlockBuilder {
    private var blocks: [MathPromptBlock] = []
    private var markdown = ""
    private var formulas: [String] = []

    mutating func addText(_ text: String) {
        // A blank line (nothing but spaces between two line breaks) ends a
        // paragraph; any other line break is kept. The first and last pieces
        // carry on lines a formula is on, so only lines between are judged.
        let lines = text.components(separatedBy: "\n")
        var endsParagraph = false
        for (lineIndex, line) in lines.enumerated() {
            let isBlankLine = lineIndex > 0 && lineIndex < lines.count - 1 && line.trimmingCharacters(in: .whitespaces).isEmpty
            if isBlankLine {
                endsParagraph = true
                continue
            }
            if lineIndex > 0 {
                if endsParagraph { finishParagraph() } else { markdown += "\n" }
                endsParagraph = false
            }
            markdown += line
        }
    }

    mutating func addInlineFormula(_ latex: String) {
        guard formulas.count < Int(MathPromptParagraph.lastPlaceholder - MathPromptParagraph.firstPlaceholder) else {
            markdown += "$\(latex)$"
            return
        }
        markdown.append(MathPromptParagraph.placeholder(for: formulas.count))
        formulas.append(latex)
    }

    mutating func addDisplayFormula(_ latex: String) {
        finishParagraph()
        blocks.append(.displayFormula(latex))
    }

    mutating func finish() -> [MathPromptBlock] {
        finishParagraph()
        return blocks
    }

    private mutating func finishParagraph() {
        let trimmed = markdown.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { blocks.append(.paragraph(MathPromptParagraph(markdown: trimmed, formulas: formulas))) }
        markdown = ""
        formulas = []
    }
}

/// Finds the maths in Markdown, by promptMarkup.ts's rules.
enum MathPromptTokenizer {
    enum Token: Equatable {
        case text(String)
        case inlineFormula(String)
        case displayFormula(String)
    }

    static func tokens(in text: String) -> [Token] {
        let characters = Array(text)
        var tokens: [Token] = []
        var pendingText = ""
        func flushText() {
            if !pendingText.isEmpty { tokens.append(.text(pendingText)) }
            pendingText = ""
        }
        func formula(_ latex: [Character], isDisplay: Bool) {
            let trimmed = String(latex).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return }
            flushText()
            tokens.append(isDisplay ? .displayFormula(trimmed) : .inlineFormula(trimmed))
        }

        var index = 0
        while index < characters.count {
            let character = characters[index]
            let next = index + 1 < characters.count ? characters[index + 1] : nil

            // \$ is a dollar sign: kept escaped, so the Markdown shows a plain $.
            if character == "\\", next == "$" {
                pendingText += "\\$"
                index += 2
                continue
            }
            // `code` stays text, $ and all.
            if character == "`", let closing = firstIndex(of: ["`"], in: characters, from: index + 1), closing > index + 1 {
                pendingText += String(characters[index...closing])
                index = closing + 1
                continue
            }
            if character == "\\", next == "(" || next == "[" {
                let closingDelimiter: [Character] = next == "(" ? ["\\", ")"] : ["\\", "]"]
                if let closing = firstIndex(of: closingDelimiter, in: characters, from: index + 2), closing > index + 2 {
                    formula(Array(characters[(index + 2)..<closing]), isDisplay: next == "[")
                    index = closing + 2
                    continue
                }
            }
            if character == "$", next == "$" {
                if let closing = firstIndex(of: ["$", "$"], in: characters, from: index + 2), closing > index + 2 {
                    formula(Array(characters[(index + 2)..<closing]), isDisplay: true)
                    index = closing + 2
                    continue
                }
            }
            if character == "$", next != "$", let closing = inlineClosing(in: characters, openingAt: index) {
                formula(Array(characters[(index + 1)..<closing]), isDisplay: false)
                index = closing + 1
                continue
            }
            pendingText.append(character)
            index += 1
        }
        flushText()
        return tokens
    }

    /// Where the $ closing the inline formula opened at `openingIndex` is, or
    /// nil if it isn't maths: a non-space after the opening $, a non-space
    /// before the closing one, no digit after it, no blank line between.
    private static func inlineClosing(in characters: [Character], openingAt openingIndex: Int) -> Int? {
        guard openingIndex + 1 < characters.count, !characters[openingIndex + 1].isWhitespace else { return nil }
        var index = openingIndex + 1
        while index < characters.count {
            let character = characters[index]
            if character == "\\" {
                index += 2
                continue
            }
            if character == "\n", index + 1 < characters.count, characters[index + 1] == "\n" { return nil }
            // LaTeX has no backticks: code starts here, so the $ before it was a price.
            if character == "`" { return nil }
            if character == "$" {
                let before = characters[index - 1]
                let after = index + 1 < characters.count ? characters[index + 1] : nil
                if !before.isWhitespace, !(after?.isNumber ?? false) {
                    return index > openingIndex + 1 ? index : nil
                }
                // " $x": this one opens, so the one before it was a price ("it's $20, and $x$ is…").
                if before.isWhitespace, let after, !after.isWhitespace { return nil }
            }
            index += 1
        }
        return nil
    }

    private static func firstIndex(of pattern: [Character], in characters: [Character], from start: Int) -> Int? {
        guard !pattern.isEmpty, start <= characters.count - pattern.count else { return nil }
        for index in start...(characters.count - pattern.count) where Array(characters[index..<(index + pattern.count)]) == pattern {
            return index
        }
        return nil
    }
}

// MARK: - A Formula's Picture

/// A photograph of a formula (dark ink on the transparent page) as a mask
/// trimmed to its ink: what's left is each pixel's coverage, 0 to 255, so the
/// picture can be coloured like the text around it.
struct MathFormulaMask: Equatable {
    /// Coverage, row by row from the top.
    var coverage: [UInt8]
    var pixelWidth: Int
    var pixelHeight: Int
    /// The baseline, in pixels down from the top.
    var baselinePixels: Double

    /// Coverage below this is the page's own faint noise, not ink.
    static let inkThreshold: UInt8 = 6

    /// Reads coverage from premultiplied RGBA pixels drawn over white:
    /// white is no ink and black is full ink, whatever the photograph's own
    /// alpha (drawing over white makes a transparent and an opaque photograph read the same).
    static func coverage(fromRGBAOverWhite pixels: [UInt8], pixelCount: Int) -> [UInt8] {
        var coverage = [UInt8](repeating: 0, count: pixelCount)
        for pixel in 0..<pixelCount {
            let offset = pixel * 4
            guard offset + 2 < pixels.count else { break }
            // The darkest channel: anti-aliased grey ink reads the same in each.
            let darkest = min(pixels[offset], pixels[offset + 1], pixels[offset + 2])
            coverage[pixel] = 255 - darkest
        }
        return coverage
    }

    /// The smallest rect holding every inked pixel, or nil if there's none.
    static func inkBounds(coverage: [UInt8], width: Int, height: Int) -> (minimumX: Int, minimumY: Int, maximumX: Int, maximumY: Int)? {
        var minimumX = width
        var minimumY = height
        var maximumX = -1
        var maximumY = -1
        for row in 0..<height {
            let rowStart = row * width
            for column in 0..<width where coverage[rowStart + column] >= inkThreshold {
                minimumX = min(minimumX, column)
                maximumX = max(maximumX, column)
                minimumY = min(minimumY, row)
                maximumY = max(maximumY, row)
            }
        }
        return maximumX >= 0 ? (minimumX, minimumY, maximumX, maximumY) : nil
    }

    /// Trims a formula's photograph to its ink, keeping `horizontalMarginPixels`
    /// either side (so a full stop after it doesn't touch it) and one pixel
    /// above and below. Nil when there's no ink at all.
    static func trimmed(coverage: [UInt8], width: Int, height: Int, baselinePixels: Double, horizontalMarginPixels: Int) -> MathFormulaMask? {
        guard width > 0, height > 0, coverage.count >= width * height,
              let ink = inkBounds(coverage: coverage, width: width, height: height) else { return nil }
        let left = max(0, ink.minimumX - horizontalMarginPixels)
        let right = min(width - 1, ink.maximumX + horizontalMarginPixels)
        let top = max(0, ink.minimumY - 1)
        let bottom = min(height - 1, ink.maximumY + 1)
        let trimmedWidth = right - left + 1
        let trimmedHeight = bottom - top + 1
        var trimmedCoverage = [UInt8](repeating: 0, count: trimmedWidth * trimmedHeight)
        for row in 0..<trimmedHeight {
            let sourceStart = (top + row) * width + left
            let destinationStart = row * trimmedWidth
            trimmedCoverage.replaceSubrange(destinationStart..<(destinationStart + trimmedWidth), with: coverage[sourceStart..<(sourceStart + trimmedWidth)])
        }
        return MathFormulaMask(coverage: trimmedCoverage, pixelWidth: trimmedWidth, pixelHeight: trimmedHeight, baselinePixels: baselinePixels - Double(top))
    }

    /// How far the picture reaches below the baseline, in pixels (negative when all of it is above, as for a lone superscript).
    var depthPixels: Double { Double(pixelHeight) - baselinePixels }
}

// MARK: - The Formula Being Drawn

/// The one formula the hidden page is drawing, known by its request ID.
/// Every answer about a formula (the page's mathRendered or mathFailed, the
/// photograph of it, the reply to the command, its timeout) names the
/// request it's for, and only the current request's answer finishes it. So
/// a photograph that comes back after its formula timed out, once the next
/// formula is being drawn, is dropped instead of finishing that next one
/// with the earlier formula's picture.
struct MathFormulaRequestSlot<Request> {
    private(set) var current: (requestID: String, request: Request)?

    /// `requestID` is the one being drawn now (the last one started).
    mutating func start(_ requestID: String, _ request: Request) {
        current = (requestID, request)
    }

    /// Takes the request out if it's the current one; nil, with the slot
    /// unchanged, for any other (an answer that came too late).
    mutating func finish(_ requestID: String) -> Request? {
        guard let current, current.requestID == requestID else { return nil }
        self.current = nil
        return current.request
    }

    /// Takes out whatever is being drawn (the page's process ended).
    mutating func finishWhateverIsCurrent() -> Request? {
        defer { current = nil }
        return current?.request
    }

    func isCurrent(_ requestID: String) -> Bool {
        current?.requestID == requestID
    }
}
