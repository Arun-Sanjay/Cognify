//
//  SampleLessonPDF.swift
//  Cognify tools/sample-lesson
//
//  Draws the welcome tour's sample lesson, "Adding fractions with unlike
//  denominators", as a two-page A4 PDF: our own words, our own diagram, no
//  textbook material. Page 1 has the worked example (1/3 + 1/4) with its
//  two denominators marked, because the tour asks Cognify to point at them,
//  and the fraction bars Cognify then draws on its board. Page 2 has the
//  common mix-up, why the least common multiple, and four to try.
//
//  Built and run by make-sample-lesson.sh (Xcode's swiftc, no network):
//
//      tools/sample-lesson/make-sample-lesson.sh
//
//  The same bytes every run on one macOS version: CoreGraphics stamps the
//  creation and modification dates and a random file ID, and this program
//  replaces them with fixed values of the same length (so the cross-reference
//  offsets stay right). The Producer line names the macOS build, so another
//  macOS version gives a slightly different file with the same pages.
//

import AppKit
import CoreGraphics
import CryptoKit
import Foundation

// MARK: - Page and ink

/// A4, in points.
let pageSize = CGSize(width: 595.28, height: 841.89)
let pageMargin: CGFloat = 56
let contentWidth = pageSize.width - pageMargin * 2

func colour(_ hex: UInt32, alpha: CGFloat = 1) -> NSColor {
    NSColor(
        srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
        green: CGFloat((hex >> 8) & 0xFF) / 255,
        blue: CGFloat(hex & 0xFF) / 255,
        alpha: alpha
    )
}

/// Print colours: dark ink on white, and Cognify's spectrum for the two
/// kinds of piece (Indigo thirds, Rose quarters). Violet is darkened so
/// small text in it still reads on paper.
enum Ink {
    static let text = colour(0x1A1A21)
    static let secondary = colour(0x55555F)
    static let tertiary = colour(0x7A7A85)
    static let violet = colour(0x6E45D6)
    static let thirds = colour(0x6C7CFF)
    static let quarters = colour(0xFF5C9A)
    static let panel = colour(0xF4F2FB)
    static let panelEdge = colour(0xDCD6F2)
    static let barEdge = colour(0x3A3A44)
    static let barEmpty = colour(0xFFFFFF)
    static let highlight = colour(0xA56BFF, alpha: 0.16)
    static let wrong = colour(0xD64545)
}

enum Typeface {
    static func charter(_ size: CGFloat, bold: Bool = false) -> NSFont {
        NSFont(name: bold ? "Charter-Bold" : "Charter-Roman", size: size) ?? NSFont.systemFont(ofSize: size, weight: bold ? .bold : .regular)
    }

    static func charterItalic(_ size: CGFloat) -> NSFont {
        NSFont(name: "Charter-Italic", size: size) ?? charter(size)
    }

    static func helvetica(_ size: CGFloat, weight: NSFont.Weight = .regular) -> NSFont {
        let name: String
        switch weight {
        case .bold: name = "HelveticaNeue-Bold"
        case .medium, .semibold: name = "HelveticaNeue-Medium"
        default: name = "HelveticaNeue"
        }
        return NSFont(name: name, size: size) ?? NSFont.systemFont(ofSize: size, weight: weight)
    }
}

// MARK: - Text

func attributed(_ text: String, font: NSFont, color: NSColor = Ink.text, lineHeight: CGFloat? = nil, kern: CGFloat = 0, alignment: NSTextAlignment = .left) -> NSMutableAttributedString {
    let paragraphStyle = NSMutableParagraphStyle()
    paragraphStyle.alignment = alignment
    if let lineHeight {
        paragraphStyle.minimumLineHeight = lineHeight
        paragraphStyle.maximumLineHeight = lineHeight
    }
    var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color, .paragraphStyle: paragraphStyle]
    if kern != 0 { attributes[.kern] = kern }
    return NSMutableAttributedString(string: text, attributes: attributes)
}

/// Body text where **words between double asterisks** are bold.
func bodyText(_ text: String, size: CGFloat = 11.5, color: NSColor = Ink.text) -> NSMutableAttributedString {
    let result = NSMutableAttributedString()
    let pieces = text.components(separatedBy: "**")
    for (pieceIndex, piece) in pieces.enumerated() {
        let isBold = pieceIndex % 2 == 1
        result.append(attributed(piece, font: Typeface.charter(size, bold: isBold), color: color, lineHeight: size * 1.42))
    }
    return result
}

func measuredHeight(_ text: NSAttributedString, width: CGFloat) -> CGFloat {
    ceil(text.boundingRect(with: CGSize(width: width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading]).height)
}

func measuredWidth(_ text: NSAttributedString) -> CGFloat {
    ceil(text.size().width)
}

// MARK: - Maths pieces

/// One piece of a maths line: a stacked fraction, or an operator or word on the axis.
enum MathsPiece {
    case fraction(numerator: String, denominator: String, marksDenominator: Bool = false, color: NSColor = Ink.text)
    case symbol(String)
}

/// A line of maths with stacked fractions, laid out along one axis (the fraction bars' height).
struct MathsLine {
    let pieces: [MathsPiece]
    let fontSize: CGFloat
    var spacing: CGFloat { fontSize * 0.42 }

    private var digitFont: NSFont { Typeface.charter(fontSize) }
    private var numberHeight: CGFloat { ceil(fontSize * 1.18) }
    private var barGap: CGFloat { max(2, fontSize * 0.14) }
    var height: CGFloat { numberHeight * 2 + barGap * 2 + 1.2 }
    /// The axis: where fraction bars sit and operators are centred, from the top.
    var axis: CGFloat { numberHeight + barGap + 0.6 }

    private func pieceWidth(_ piece: MathsPiece) -> CGFloat {
        switch piece {
        case .fraction(let numerator, let denominator, _, _):
            let numeratorWidth = measuredWidth(attributed(numerator, font: digitFont))
            let denominatorWidth = measuredWidth(attributed(denominator, font: digitFont))
            return max(numeratorWidth, denominatorWidth) + fontSize * 0.36
        case .symbol(let text):
            return measuredWidth(attributed(text, font: digitFont))
        }
    }

    var width: CGFloat {
        pieces.map(pieceWidth).reduce(0, +) + spacing * CGFloat(max(0, pieces.count - 1))
    }

    /// Draws with its top-left at `origin`; returns the frames of denominators marked to be pointed at.
    @discardableResult
    func draw(at origin: CGPoint) -> [CGRect] {
        var markedDenominatorFrames: [CGRect] = []
        var x = origin.x
        for piece in pieces {
            let width = pieceWidth(piece)
            switch piece {
            case .fraction(let numerator, let denominator, let marksDenominator, let color):
                let numeratorText = attributed(numerator, font: digitFont, color: color)
                let denominatorText = attributed(denominator, font: digitFont, color: color)
                let numeratorWidth = measuredWidth(numeratorText)
                let denominatorWidth = measuredWidth(denominatorText)
                numeratorText.draw(at: CGPoint(x: x + (width - numeratorWidth) / 2, y: origin.y))
                let barY = origin.y + axis
                let barPath = NSBezierPath()
                barPath.move(to: CGPoint(x: x + 1, y: barY))
                barPath.line(to: CGPoint(x: x + width - 1, y: barY))
                barPath.lineWidth = max(0.9, fontSize * 0.055)
                color.setStroke()
                barPath.stroke()
                let denominatorOrigin = CGPoint(x: x + (width - denominatorWidth) / 2, y: barY + barGap + 0.6)
                if marksDenominator {
                    let markFrame = CGRect(x: denominatorOrigin.x - fontSize * 0.22, y: denominatorOrigin.y + fontSize * 0.06, width: denominatorWidth + fontSize * 0.44, height: numberHeight - fontSize * 0.02)
                    Ink.highlight.setFill()
                    NSBezierPath(roundedRect: markFrame, xRadius: fontSize * 0.2, yRadius: fontSize * 0.2).fill()
                    markedDenominatorFrames.append(markFrame)
                }
                denominatorText.draw(at: denominatorOrigin)
            case .symbol(let text):
                let symbolText = attributed(text, font: digitFont)
                symbolText.draw(at: CGPoint(x: x, y: origin.y + axis - numberHeight / 2 - fontSize * 0.04))
            }
            x += width + spacing
        }
        return markedDenominatorFrames
    }
}

// MARK: - Page writer

/// Draws one page top to bottom (a flipped context: y grows down the page).
final class PageWriter {
    let context: CGContext
    var cursorY: CGFloat = pageMargin

    init(context: CGContext) {
        self.context = context
    }

    func space(_ amount: CGFloat) { cursorY += amount }

    func overline(_ text: String) {
        let overlineText = attributed(text.uppercased(), font: Typeface.helvetica(8.5, weight: .medium), color: Ink.violet, kern: 1.1)
        overlineText.draw(at: CGPoint(x: pageMargin, y: cursorY))
        cursorY += 16
    }

    func title(_ text: String) {
        let titleText = attributed(text, font: Typeface.charter(23, bold: true), lineHeight: 28)
        let height = measuredHeight(titleText, width: contentWidth)
        titleText.draw(with: CGRect(x: pageMargin, y: cursorY, width: contentWidth, height: height), options: [.usesLineFragmentOrigin])
        cursorY += height
    }

    func heading(number: Int, _ text: String) {
        let headingText = NSMutableAttributedString()
        headingText.append(attributed("\(number)   ", font: Typeface.helvetica(12.5, weight: .bold), color: Ink.violet))
        headingText.append(attributed(text, font: Typeface.helvetica(12.5, weight: .bold)))
        headingText.draw(at: CGPoint(x: pageMargin, y: cursorY))
        cursorY += 22
    }

    func paragraph(_ text: NSAttributedString, indent: CGFloat = 0, width: CGFloat? = nil) {
        let textWidth = width ?? (contentWidth - indent)
        let height = measuredHeight(text, width: textWidth)
        text.draw(with: CGRect(x: pageMargin + indent, y: cursorY, width: textWidth, height: height), options: [.usesLineFragmentOrigin, .usesFontLeading])
        cursorY += height
    }

    func rule() {
        let rulePath = NSBezierPath()
        rulePath.move(to: CGPoint(x: pageMargin, y: cursorY))
        rulePath.line(to: CGPoint(x: pageSize.width - pageMargin, y: cursorY))
        rulePath.lineWidth = 0.6
        Ink.panelEdge.setStroke()
        rulePath.stroke()
    }

    func footer(pageNumber: Int, pageCount: Int) {
        let footerText = attributed(
            "Cognify sample lesson · written for Cognify, free to use and share · page \(pageNumber) of \(pageCount)",
            font: Typeface.helvetica(8, weight: .regular),
            color: Ink.tertiary
        )
        footerText.draw(at: CGPoint(x: pageMargin, y: pageSize.height - pageMargin + 18))
    }

    // MARK: The fraction bars

    /// One bar cut into `parts` pieces, the first ones filled: `filled` pairs of (count, colour).
    func fractionBar(frame: CGRect, parts: Int, filled: [(count: Int, color: NSColor)]) {
        let pieceWidth = frame.width / CGFloat(parts)
        var filledSoFar = 0
        for (count, color) in filled {
            for pieceIndex in filledSoFar..<(filledSoFar + count) {
                let pieceFrame = CGRect(x: frame.minX + pieceWidth * CGFloat(pieceIndex), y: frame.minY, width: pieceWidth, height: frame.height)
                color.withAlphaComponent(0.82).setFill()
                NSBezierPath(rect: pieceFrame).fill()
            }
            filledSoFar += count
        }
        Ink.barEdge.setStroke()
        for divisionIndex in 1..<parts {
            let divisionX = frame.minX + pieceWidth * CGFloat(divisionIndex)
            let divisionPath = NSBezierPath()
            divisionPath.move(to: CGPoint(x: divisionX, y: frame.minY))
            divisionPath.line(to: CGPoint(x: divisionX, y: frame.maxY))
            divisionPath.lineWidth = 0.7
            divisionPath.stroke()
        }
        let outline = NSBezierPath(rect: frame)
        outline.lineWidth = 1.1
        outline.stroke()
    }

    /// Figure 1: a third and a quarter, the same two cut into twelfths, and their sum.
    func fractionBarsFigure() {
        let labelColumnWidth: CGFloat = 54
        let barWidth: CGFloat = 300
        let barHeight: CGFloat = 18
        let rowHeight: CGFloat = 35
        let barX = pageMargin + labelColumnWidth
        let wordsX = barX + barWidth + 14

        struct BarRow {
            let numerator: String
            let denominator: String
            let parts: Int
            let filled: [(count: Int, color: NSColor)]
            let words: String
        }
        let firstRows = [
            BarRow(numerator: "1", denominator: "3", parts: 3, filled: [(1, Ink.thirds)], words: "one third"),
            BarRow(numerator: "1", denominator: "4", parts: 4, filled: [(1, Ink.quarters)], words: "one quarter"),
        ]
        let twelfthsRows = [
            BarRow(numerator: "4", denominator: "12", parts: 12, filled: [(4, Ink.thirds)], words: "the same third"),
            BarRow(numerator: "3", denominator: "12", parts: 12, filled: [(3, Ink.quarters)], words: "the same quarter"),
            BarRow(numerator: "7", denominator: "12", parts: 12, filled: [(4, Ink.thirds), (3, Ink.quarters)], words: "together"),
        ]

        func drawRow(_ row: BarRow) {
            let fraction = MathsLine(pieces: [.fraction(numerator: row.numerator, denominator: row.denominator)], fontSize: 11)
            fraction.draw(at: CGPoint(x: pageMargin + 6, y: cursorY + (barHeight - fraction.height) / 2))
            fractionBar(frame: CGRect(x: barX, y: cursorY, width: barWidth, height: barHeight), parts: row.parts, filled: row.filled)
            attributed(row.words, font: Typeface.charterItalic(11), color: Ink.secondary)
                .draw(at: CGPoint(x: wordsX, y: cursorY + 1))
            cursorY += rowHeight
        }

        firstRows.forEach(drawRow)
        paragraph(bodyText("Cut both bars into twelfths, because 12 is the smallest number both 3 and 4 go into:", size: 10.5, color: Ink.secondary))
        space(8)
        twelfthsRows.forEach(drawRow)
        cursorY -= 6
        let caption = attributed("Figure 1. The same amounts, cut into pieces of one size, can be counted together.", font: Typeface.helvetica(8.5), color: Ink.tertiary)
        caption.draw(at: CGPoint(x: pageMargin, y: cursorY))
        cursorY += 14
    }

    func drawLeader(from start: CGPoint, to end: CGPoint, color: NSColor) {
        let leader = NSBezierPath()
        leader.move(to: start)
        leader.line(to: end)
        leader.lineWidth = 0.8
        color.setStroke()
        leader.stroke()
    }

    // MARK: The worked example

    func workedExampleBox() {
        let boxTop = cursorY
        let innerMargin: CGFloat = 18
        let innerWidth = contentWidth - innerMargin * 2
        let panelFrameTopLeft = CGPoint(x: pageMargin, y: boxTop)

        // The steps are measured first, so the panel can be drawn behind them.
        let steps = [
            "**Look at the denominators**, the bottom numbers: 3 and 4. They're different, so the pieces are different sizes and can't be added yet.",
            "**Find a denominator both can share.** The least common multiple of 3 and 4 is 12 (count in threes: 3, 6, 9, 12; in fours: 4, 8, 12).",
            "**Rewrite each fraction over 12.** Multiply its top and bottom by the same number: 1/3 is 4/12 (both × 4) and 1/4 is 3/12 (both × 3).",
            "**Add the numerators and keep the denominator:** 4 twelfths and 3 twelfths make 7 twelfths.",
            "**Simplify if you can.** 7 and 12 share no factor except 1, so 7/12 is the answer.",
        ]
        let headingLine = attributed("WORKED EXAMPLE", font: Typeface.helvetica(8.5, weight: .medium), color: Ink.violet, kern: 1.1)
        let question = MathsLine(pieces: [
            .fraction(numerator: "1", denominator: "3", marksDenominator: true),
            .symbol("+"),
            .fraction(numerator: "1", denominator: "4", marksDenominator: true),
        ], fontSize: 26)
        let answer = MathsLine(pieces: [
            .fraction(numerator: "1", denominator: "3"), .symbol("+"), .fraction(numerator: "1", denominator: "4"),
            .symbol("="),
            .fraction(numerator: "4", denominator: "12", color: Ink.thirds.blended(withFraction: 0.35, of: Ink.text) ?? Ink.thirds),
            .symbol("+"),
            .fraction(numerator: "3", denominator: "12", color: Ink.quarters.blended(withFraction: 0.35, of: Ink.text) ?? Ink.quarters),
            .symbol("="),
            .fraction(numerator: "7", denominator: "12"),
        ], fontSize: 17)
        let stepNumberWidth: CGFloat = 22
        let stepTexts = steps.map { bodyText($0, size: 10.75) }
        let stepsHeight = stepTexts.map { measuredHeight($0, width: innerWidth - stepNumberWidth) + 5 }.reduce(0, +)
        let questionBlockHeight = question.height + 12
        let boxHeight = innerMargin + 14 + questionBlockHeight + 10 + stepsHeight + 8 + answer.height + innerMargin

        let panelFrame = CGRect(origin: panelFrameTopLeft, size: CGSize(width: contentWidth, height: boxHeight))
        Ink.panel.setFill()
        let panelPath = NSBezierPath(roundedRect: panelFrame, xRadius: 10, yRadius: 10)
        panelPath.fill()
        Ink.panelEdge.setStroke()
        panelPath.lineWidth = 0.8
        panelPath.stroke()

        var y = boxTop + innerMargin
        headingLine.draw(at: CGPoint(x: pageMargin + innerMargin, y: y))
        y += 14

        // The question, big, with its two denominators washed in Violet and labelled.
        let questionX = pageMargin + innerMargin + 8
        let markedFrames = question.draw(at: CGPoint(x: questionX, y: y))
        if let lastMark = markedFrames.last {
            // Labels to the right, each with a short leader to the last fraction's part.
            let labelX = lastMark.maxX + 26
            let numeratorCentreY = y + question.axis - question.fontSize * 0.62
            let numeratorLabel = attributed("the numerators", font: Typeface.helvetica(9.5), color: Ink.tertiary)
            numeratorLabel.draw(at: CGPoint(x: labelX, y: numeratorCentreY - 6))
            drawLeader(from: CGPoint(x: labelX - 4, y: numeratorCentreY), to: CGPoint(x: lastMark.maxX + 3, y: numeratorCentreY), color: Ink.tertiary)
            let denominatorLabel = attributed("the denominators", font: Typeface.helvetica(9.5, weight: .medium), color: Ink.violet)
            denominatorLabel.draw(at: CGPoint(x: labelX, y: lastMark.midY - 6))
            drawLeader(from: CGPoint(x: labelX - 4, y: lastMark.midY), to: CGPoint(x: lastMark.maxX + 3, y: lastMark.midY), color: Ink.violet)
        }
        y += questionBlockHeight

        for (stepIndex, stepText) in stepTexts.enumerated() {
            let numberText = attributed("\(stepIndex + 1).", font: Typeface.helvetica(10.5, weight: .bold), color: Ink.violet)
            numberText.draw(at: CGPoint(x: pageMargin + innerMargin, y: y + 1))
            let stepHeight = measuredHeight(stepText, width: innerWidth - stepNumberWidth)
            stepText.draw(with: CGRect(x: pageMargin + innerMargin + stepNumberWidth, y: y, width: innerWidth - stepNumberWidth, height: stepHeight), options: [.usesLineFragmentOrigin, .usesFontLeading])
            y += stepHeight + 5
        }
        y += 8
        answer.draw(at: CGPoint(x: pageMargin + innerMargin + 8, y: y))
        cursorY = boxTop + boxHeight
    }

    // MARK: Page 2 pieces

    func mixUpLine() {
        let wrongLine = MathsLine(pieces: [
            .fraction(numerator: "1", denominator: "3"), .symbol("+"), .fraction(numerator: "1", denominator: "4"),
            .symbol("≠"),
            .fraction(numerator: "2", denominator: "7", color: Ink.wrong),
        ], fontSize: 17)
        wrongLine.draw(at: CGPoint(x: pageMargin + 8, y: cursorY))
        let note = attributed("Wrong: it adds the tops and adds the bottoms.", font: Typeface.charterItalic(11), color: Ink.secondary)
        note.draw(at: CGPoint(x: pageMargin + 8 + wrongLine.width + 18, y: cursorY + wrongLine.axis - 8))
        cursorY += wrongLine.height + 8
    }

    func practiceQuestions() {
        let questions: [MathsLine] = [
            MathsLine(pieces: [.fraction(numerator: "1", denominator: "2"), .symbol("+"), .fraction(numerator: "1", denominator: "3")], fontSize: 17),
            MathsLine(pieces: [.fraction(numerator: "2", denominator: "5"), .symbol("+"), .fraction(numerator: "1", denominator: "4")], fontSize: 17),
            MathsLine(pieces: [.fraction(numerator: "3", denominator: "4"), .symbol("−"), .fraction(numerator: "1", denominator: "6")], fontSize: 17),
            MathsLine(pieces: [.fraction(numerator: "5", denominator: "6"), .symbol("+"), .fraction(numerator: "3", denominator: "8")], fontSize: 17),
        ]
        let columnWidth = contentWidth / 4
        var tallest: CGFloat = 0
        for (questionIndex, question) in questions.enumerated() {
            let columnX = pageMargin + columnWidth * CGFloat(questionIndex)
            attributed("\(Character(UnicodeScalar(97 + questionIndex)!)))", font: Typeface.helvetica(10.5, weight: .bold), color: Ink.violet)
                .draw(at: CGPoint(x: columnX, y: cursorY + question.axis - 7))
            question.draw(at: CGPoint(x: columnX + 20, y: cursorY))
            tallest = max(tallest, question.height)
        }
        cursorY += tallest + 12
    }
}

// MARK: - The lesson

func drawPageOne(_ writer: PageWriter) {
    writer.overline("Cognify sample lesson · Fractions")
    writer.title("Adding fractions with unlike denominators")
    writer.space(10)
    writer.paragraph(bodyText("You can only add pieces of the same size. A third and a quarter are different sizes of piece, so before adding 1/3 and 1/4 we cut both into pieces of one size: twelfths. Then it's just counting."))
    writer.space(16)
    writer.workedExampleBox()
    writer.space(20)
    writer.heading(number: 1, "The picture")
    writer.space(8)
    writer.fractionBarsFigure()
    writer.footer(pageNumber: 1, pageCount: 2)
}

func drawPageTwo(_ writer: PageWriter) {
    writer.overline("Cognify sample lesson · Fractions")
    writer.space(6)
    writer.heading(number: 2, "A common mix-up")
    writer.mixUpLine()
    writer.paragraph(bodyText("A quick check shows it can't be right: 2/7 is less than 1/3 (two sevenths is smaller than one third), and adding a quarter can't make something smaller. The denominators say what size the pieces are; they're never added."))
    writer.space(22)
    writer.heading(number: 3, "Why the least common multiple?")
    writer.paragraph(bodyText("Any denominator both fractions share works. For 1/6 + 1/4, twenty-fourths are fine: 4/24 + 6/24 = 10/24, which simplifies to 5/12. The **least** common multiple, 12, gets there straight away: 2/12 + 3/12 = 5/12. Smaller numbers, less to simplify."))
    writer.space(22)
    writer.heading(number: 4, "Try these")
    writer.paragraph(bodyText("Find the least common multiple of the denominators first, then rewrite, add (or subtract), and simplify.", size: 11, color: Ink.secondary))
    writer.space(14)
    writer.practiceQuestions()
    writer.space(18)
    writer.rule()
    writer.space(10)
    writer.paragraph(attributed("Answers: a) 5/6   b) 13/20   c) 7/12   d) 29/24, which is 1 and 5/24", font: Typeface.helvetica(9), color: Ink.tertiary))
    writer.footer(pageNumber: 2, pageCount: 2)
}

// MARK: - Writing the file

/// Fixed creation and modification dates and file ID, of the same lengths CoreGraphics wrote, so
/// the file is the same each run and its cross-reference offsets stay right.
func makeReproducible(_ pdfData: Data) -> Data {
    guard var text = String(data: pdfData, encoding: .isoLatin1) else { return pdfData }
    if let dateExpression = try? NSRegularExpression(pattern: "\\(D:\\d{14}") {
        text = dateExpression.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: "(D:20261113000000")
    }
    guard let identifierExpression = try? NSRegularExpression(pattern: "/ID\\s*\\[\\s*<([0-9a-fA-F]+)>\\s*<([0-9a-fA-F]+)>\\s*\\]") else {
        return text.data(using: .isoLatin1) ?? pdfData
    }
    let wholeRange = NSRange(text.startIndex..., in: text)
    guard let match = identifierExpression.firstMatch(in: text, range: wholeRange),
          let firstRange = Range(match.range(at: 1), in: text),
          let secondRange = Range(match.range(at: 2), in: text) else {
        return text.data(using: .isoLatin1) ?? pdfData
    }
    // The ID becomes a digest of the file with its ID zeroed: fixed for these pages, new when they change.
    let identifierLength = text[firstRange].count
    let zeroedIdentifier = String(repeating: "0", count: identifierLength)
    var zeroedText = text
    zeroedText.replaceSubrange(secondRange, with: String(repeating: "0", count: text[secondRange].count))
    zeroedText.replaceSubrange(firstRange, with: zeroedIdentifier)
    let digest = Insecure.MD5.hash(data: zeroedText.data(using: .isoLatin1) ?? Data())
    let digestHex = digest.map { String(format: "%02x", $0) }.joined()
    let fixedIdentifier = String(String(repeating: digestHex, count: identifierLength / digestHex.count + 1).prefix(identifierLength))
    text.replaceSubrange(secondRange, with: String(fixedIdentifier.prefix(text[secondRange].count)))
    text.replaceSubrange(firstRange, with: fixedIdentifier)
    return text.data(using: .isoLatin1) ?? pdfData
}

@main
struct SampleLessonPDF {
    static func main() {
        guard CommandLine.arguments.count == 2 else {
            FileHandle.standardError.write(Data("usage: sample-lesson-pdf <output.pdf>\n".utf8))
            exit(2)
        }
        let outputURL = URL(fileURLWithPath: CommandLine.arguments[1])
        let pdfData = NSMutableData()
        var mediaBox = CGRect(origin: .zero, size: pageSize)
        let documentInfo: [CFString: Any] = [
            kCGPDFContextTitle: "Adding fractions with unlike denominators",
            kCGPDFContextAuthor: "Cognify",
            kCGPDFContextSubject: "Cognify's sample lesson for the welcome tour",
            kCGPDFContextCreator: "Cognify tools/sample-lesson",
        ]
        guard let consumer = CGDataConsumer(data: pdfData as CFMutableData),
              let context = CGContext(consumer: consumer, mediaBox: &mediaBox, documentInfo as CFDictionary) else {
            FileHandle.standardError.write(Data("Couldn't make a PDF context\n".utf8))
            exit(1)
        }
        for drawPage in [drawPageOne, drawPageTwo] {
            context.beginPDFPage(nil)
            context.saveGState()
            // Top-down drawing, like a page is read.
            context.translateBy(x: 0, y: pageSize.height)
            context.scaleBy(x: 1, y: -1)
            NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: true)
            drawPage(PageWriter(context: context))
            NSGraphicsContext.current = nil
            context.restoreGState()
            context.endPDFPage()
        }
        context.closePDF()
        do {
            try makeReproducible(pdfData as Data).write(to: outputURL)
        } catch {
            FileHandle.standardError.write(Data("Couldn't write \(outputURL.path): \(error.localizedDescription)\n".utf8))
            exit(1)
        }
        print(outputURL.path)
    }
}
