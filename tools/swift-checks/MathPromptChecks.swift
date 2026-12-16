//
//  MathPromptChecks.swift
//  Cognify swift-checks
//
//  Offline checks for how MathPromptView finds and draws maths
//  (Cognify/MathPromptMarkup.swift): a question's Markdown split into
//  paragraphs, display formulas and inline formulas by the page's rules
//  (canvas-web/src/mathfield/promptMarkup.ts); a paragraph's Markdown styling
//  kept across its formulas; a formula's photograph turned into a mask
//  trimmed to its ink, with its baseline kept; and the hidden page's answers
//  matched to the formula they're for, so a late photograph of one formula
//  never finishes the next. Compiled together with the two files it needs
//  into a small program:
//
//      compile_and_run MathPromptChecks \
//        tools/swift-checks/MathPromptChecks.swift Cognify/MathPromptMarkup.swift Cognify/MathAnswerFieldProtocol.swift
//
//  Exit status 0 means every check passed.
//

import Foundation

@main
struct MathPromptChecks {
    static func main() {
        var recorder = MathPromptCheckRecorder()
        checkTokens(&recorder)
        checkBlocks(&recorder)
        checkPieces(&recorder)
        checkMask(&recorder)
        checkRequestSlot(&recorder)
        print("")
        print("\(recorder.passedCount) passed, \(recorder.failedCount) failed")
        exit(recorder.failedCount == 0 ? 0 : 1)
    }

    // MARK: Finding the maths

    static func checkTokens(_ recorder: inout MathPromptCheckRecorder) {
        typealias Token = MathPromptTokenizer.Token
        let expectations: [(String, [Token])] = [
            ("Solve $3x - 7 = 11$ for $x$.", [.text("Solve "), .inlineFormula("3x - 7 = 11"), .text(" for "), .inlineFormula("x"), .text(".")]),
            ("Find \\(\\frac{1}{2}\\) of 8.", [.text("Find "), .inlineFormula("\\frac{1}{2}"), .text(" of 8.")]),
            ("Simplify\n$$\\frac{x^2-1}{x-1}$$", [.text("Simplify\n"), .displayFormula("\\frac{x^2-1}{x-1}")]),
            ("\\[\n  a^2 + b^2 = c^2\n\\]", [.displayFormula("a^2 + b^2 = c^2")]),
            // Money stays text (Pandoc's rule), and \$ is a dollar sign.
            ("A pen costs $5 and a book $10.", [.text("A pen costs $5 and a book $10.")]),
            ("It's $20, and $x$ is free.", [.text("It's $20, and "), .inlineFormula("x"), .text(" is free.")]),
            ("Still $20, and `$x$` is code.", [.text("Still $20, and `$x$` is code.")]),
            ("\\$5 off $x$", [.text("\\$5 off "), .inlineFormula("x")]),
            ("$ x$ and $x $", [.text("$ x$ and $x $")]),
            // Code is left alone, $ and all.
            ("Type `$x$` to get $x$", [.text("Type `$x$` to get "), .inlineFormula("x")]),
            // A blank line ends an unclosed $.
            ("costs $3\n\nand $x$", [.text("costs $3\n\nand "), .inlineFormula("x")]),
            // An empty formula draws nothing, as on the page.
            ("$$  $$ empty", [.text(" empty")]),
        ]
        var failures: [String] = []
        for (input, expected) in expectations {
            let tokens = MathPromptTokenizer.tokens(in: input)
            if tokens != expected { failures.append("\(input.debugDescription) → \(tokens), expected \(expected)") }
        }
        recorder.record("the maths is found by the page's rules", failures: failures)
    }

    // MARK: Paragraphs and display formulas

    static func checkBlocks(_ recorder: inout MathPromptCheckRecorder) {
        func paragraph(_ markdown: String, _ formulas: [String] = []) -> MathPromptBlock {
            .paragraph(MathPromptParagraph(markdown: markdown, formulas: formulas))
        }
        let first = String(MathPromptParagraph.placeholder(for: 0))
        let second = String(MathPromptParagraph.placeholder(for: 1))
        let expectations: [(String, [MathPromptBlock])] = [
            ("Solve for $x$: $3x - 7 = 11$", [paragraph("Solve for \(first): \(second)", ["x", "3x - 7 = 11"])]),
            ("One line\nanother line\n\nA new paragraph", [paragraph("One line\nanother line"), paragraph("A new paragraph")]),
            ("Spaces count as blank:\n   \n\t\nNext", [paragraph("Spaces count as blank:"), paragraph("Next")]),
            ("Simplify\n$$\\frac{x^2-1}{x-1}$$\nfor $x \\ne 1$.", [paragraph("Simplify"), .displayFormula("\\frac{x^2-1}{x-1}"), paragraph("for \(first).", ["x \\ne 1"])]),
            ("Text\n\n$$x$$\n\nMore", [paragraph("Text"), .displayFormula("x"), paragraph("More")]),
            ("**So far:**\n1. $72 = 36 \\times 2$\n2. $\\sqrt{72}$", [paragraph("**So far:**\n1. \(first)\n2. \(second)", ["72 = 36 \\times 2", "\\sqrt{72}"])]),
            ("A line with $x$\n$y$ on the next", [paragraph("A line with \(first)\n\(second) on the next", ["x", "y"])]),
            ("", []),
            ("  \n\n  ", []),
        ]
        var failures: [String] = []
        for (input, expected) in expectations {
            let blocks = MathPromptDocument.parse(markdown: input).blocks
            if blocks != expected { failures.append("\(input.debugDescription) → \(blocks), expected \(expected)") }
        }
        // The parser's own placeholder characters can't be smuggled in.
        let smuggled = MathPromptDocument.parse(markdown: "a\u{E000}b $x$")
        if smuggled.blocks != [paragraph("ab \(first)", ["x"])] { failures.append("a placeholder character in the input → \(smuggled.blocks)") }
        let choice = MathPromptDocument.formula(latex: " 2\\sqrt{18} ")
        if choice.blocks != [.displayFormula("2\\sqrt{18}")] { failures.append("a choice → \(choice.blocks)") }
        if !MathPromptDocument.formula(latex: "  ").isEmpty { failures.append("an empty choice has a block") }
        let formulas = MathPromptDocument.parse(markdown: "Is $a$\n$$b$$\nor $c$?").formulas.map { "\($0.latex)\($0.isDisplay ? "D" : "I")" }
        if formulas != ["aI", "bD", "cI"] { failures.append("formulas in reading order → \(formulas)") }
        recorder.record("paragraphs, line breaks and display formulas are split as the page splits them", failures: failures)
    }

    // MARK: Pieces

    static func checkPieces(_ recorder: inout MathPromptCheckRecorder) {
        var failures: [String] = []
        let document = MathPromptDocument.parse(markdown: "**Solve $3x = 9$ now**, then *check* `x`.")
        guard case .paragraph(let paragraph)? = document.blocks.first else {
            recorder.record("a paragraph's Markdown styling runs across its formulas", failures: ["no paragraph: \(document.blocks)"])
            return
        }
        let pieces = paragraph.pieces()
        let shape = pieces.map { piece -> String in
            switch piece {
            case .text(let text): "text(\(String(text.characters)))"
            case .formula(let latex): "formula(\(latex))"
            }
        }
        let expectedShape = ["text(Solve )", "formula(3x = 9)", "text( now, then check x.)"]
        if shape != expectedShape { failures.append("pieces → \(shape), expected \(expectedShape)") }
        if case .text(let before)? = pieces.first, before.runs.first?.inlinePresentationIntent?.contains(.stronglyEmphasized) != true {
            failures.append("bold before the formula was lost")
        }
        if pieces.count == 3, case .text(let after) = pieces[2] {
            let boldText = after.runs.filter { $0.inlinePresentationIntent?.contains(.stronglyEmphasized) == true }.map { String(after[$0.range].characters) }.joined()
            if boldText != " now" { failures.append("bold after the formula → \(boldText.debugDescription), expected \" now\"") }
            let italicText = after.runs.filter { $0.inlinePresentationIntent?.contains(.emphasized) == true }.map { String(after[$0.range].characters) }.joined()
            if italicText != "check" { failures.append("italics → \(italicText.debugDescription)") }
        }
        let formulaOnly = MathPromptParagraph(markdown: String(MathPromptParagraph.placeholder(for: 0)), formulas: ["x"]).pieces()
        if formulaOnly != [.formula("x")] { failures.append("a paragraph that is one formula → \(formulaOnly)") }
        let unknownPlaceholder = MathPromptParagraph(markdown: "a\u{E005}b", formulas: []).pieces()
        if unknownPlaceholder.count != 1 { failures.append("a placeholder with no formula stays text → \(unknownPlaceholder)") }
        recorder.record("a paragraph's Markdown styling runs across its formulas", failures: failures)
    }

    // MARK: The photograph as a mask

    static func checkMask(_ recorder: inout MathPromptCheckRecorder) {
        var failures: [String] = []
        // Over white: white is no ink, black is full ink, grey is part; the darkest channel counts.
        let pixels: [UInt8] = [255, 255, 255, 255, 0, 0, 0, 255, 128, 128, 128, 255, 255, 200, 255, 255]
        let coverage = MathFormulaMask.coverage(fromRGBAOverWhite: pixels, pixelCount: 4)
        if coverage != [0, 255, 127, 55] { failures.append("coverage → \(coverage)") }

        // A 10 × 8 photograph with ink in columns 3–5, rows 2–5; baseline at row 5.
        let width = 10
        let height = 8
        var inked = [UInt8](repeating: 0, count: width * height)
        for row in 2...5 { for column in 3...5 { inked[row * width + column] = 200 } }
        inked[0] = 3 // below the threshold: noise, not ink
        if let bounds = MathFormulaMask.inkBounds(coverage: inked, width: width, height: height) {
            if bounds != (3, 2, 5, 5) { failures.append("ink bounds → \(bounds)") }
        } else {
            failures.append("no ink found")
        }
        if let mask = MathFormulaMask.trimmed(coverage: inked, width: width, height: height, baselinePixels: 6, horizontalMarginPixels: 2) {
            // Columns 1–7 (two either side), rows 1–6 (one above and below).
            if mask.pixelWidth != 7 || mask.pixelHeight != 6 { failures.append("trimmed size → \(mask.pixelWidth) × \(mask.pixelHeight), expected 7 × 6") }
            if mask.baselinePixels != 5 { failures.append("baseline after trimming → \(mask.baselinePixels), expected 5") }
            if mask.depthPixels != 1 { failures.append("depth → \(mask.depthPixels), expected 1") }
            if mask.coverage[1 * 7 + 2] != 200 || mask.coverage[0] != 0 { failures.append("trimmed pixels moved: \(mask.coverage)") }
        } else {
            failures.append("nothing left after trimming")
        }
        // Ink at the very edge: the margins stop at the photograph's edge.
        var edge = [UInt8](repeating: 0, count: 4 * 3)
        edge[0] = 255
        edge[11] = 255
        if let mask = MathFormulaMask.trimmed(coverage: edge, width: 4, height: 3, baselinePixels: 2, horizontalMarginPixels: 3) {
            if mask.pixelWidth != 4 || mask.pixelHeight != 3 || mask.baselinePixels != 2 { failures.append("edge ink → \(mask.pixelWidth) × \(mask.pixelHeight), baseline \(mask.baselinePixels)") }
        } else {
            failures.append("edge ink was lost")
        }
        // A superscript alone sits above the baseline: negative depth.
        var high = [UInt8](repeating: 0, count: 5 * 10)
        high[2 * 5 + 2] = 255
        if let mask = MathFormulaMask.trimmed(coverage: high, width: 5, height: 10, baselinePixels: 8, horizontalMarginPixels: 0), mask.depthPixels >= 0 {
            failures.append("a superscript's depth → \(mask.depthPixels), expected below zero")
        }
        if MathFormulaMask.trimmed(coverage: [UInt8](repeating: 0, count: 12), width: 4, height: 3, baselinePixels: 2, horizontalMarginPixels: 1) != nil {
            failures.append("a photograph with no ink made a picture")
        }
        if MathFormulaMask.trimmed(coverage: [1, 2], width: 4, height: 3, baselinePixels: 2, horizontalMarginPixels: 1) != nil {
            failures.append("too few pixels for the size made a picture")
        }
        recorder.record("a formula's photograph becomes a mask trimmed to its ink, its baseline kept", failures: failures)
    }

    // MARK: The formula being drawn

    /// Formula A times out while its photograph is still being taken; the
    /// renderer moves on to B; then A's photograph comes back. It must not
    /// finish B (B would be kept with A's picture for the whole run).
    static func checkRequestSlot(_ recorder: inout MathPromptCheckRecorder) {
        var failures: [String] = []
        var slot = MathFormulaRequestSlot<String>()
        slot.start("formula-1", "A")
        if !slot.isCurrent("formula-1") { failures.append("formula-1 isn't current after it started") }
        // A's timeout.
        if slot.finish("formula-1") != "A" { failures.append("A's timeout didn't finish A") }
        slot.start("formula-2", "B")
        // A's late photograph, then a late reply to A's command.
        if slot.isCurrent("formula-1") { failures.append("a late photograph of formula-1 counts as current while formula-2 is drawn") }
        if let finished = slot.finish("formula-1") { failures.append("a late answer for formula-1 finished \(finished)") }
        if !slot.isCurrent("formula-2") { failures.append("formula-2 stopped being current after a late answer for formula-1") }
        if slot.finish("formula-2") != "B" { failures.append("B's own photograph didn't finish B") }
        if slot.finish("formula-2") != nil { failures.append("formula-2 finished twice") }
        // The page's process ended mid-formula: whatever is being drawn ends.
        slot.start("formula-3", "C")
        if slot.finishWhateverIsCurrent() != "C" || slot.current != nil { failures.append("a crash didn't end the formula being drawn") }
        if slot.finishWhateverIsCurrent() != nil { failures.append("a crash with nothing drawn finished something") }
        recorder.record("the hidden page's answers finish only the formula they're for (a late photograph is dropped)", failures: failures)
    }
}

struct MathPromptCheckRecorder {
    private(set) var passedCount = 0
    private(set) var failedCount = 0

    mutating func record(_ checkName: String, failures: [String]) {
        if failures.isEmpty {
            passedCount += 1
            print("PASS  \(checkName)")
        } else {
            failedCount += 1
            print("FAIL  \(checkName)")
            failures.forEach { print("      \($0)") }
        }
    }
}
