//
//  MathAnswerFieldProtocol.swift
//  Cognify
//
//  The maths answer field's plain values, and the app's half of its
//  protocol with the page (canvas-web/src/mathfield/protocol.ts is the
//  page's half; version 1):
//
//      app → page   window.cognifyMathField.receive({v: 1, kind: …})
//                   setPrompt, setValue, focus, clear, setDisabled, showFeedback
//                   renderMath (the prompt-only page only)
//      page → app   the "cognifyMathField" message handler, each with v: 1
//                   ready, valueChanged, submit, dontKnow, heightChanged, focusChanged
//                   mathRendered, mathFailed (the prompt-only page only)
//
//  The prompt-only page (?promptOnly=1) has no field: it draws a question
//  on its own, or one formula at a time for MathPromptView.swift's renderer
//  to photograph; it refuses the field's commands, and the field's page
//  refuses renderMath.
//
//  The view and its web view are in MathAnswerField.swift. This file is
//  Foundation only, so tools/swift-checks/MathAnswerFieldChecks.swift checks
//  it without the rest of the app.
//

import Foundation

// MARK: - Values

/// How an answer was graded. The grading is the bridge's (plan §5 rule 4:
/// code grades); the field and the practice card only show it.
enum MathAnswerResult: String, CaseIterable {
    case correct
    case almost
    case wrong
}

/// The result of one check, and what to say about it.
struct MathAnswerFeedback: Equatable {
    var result: MathAnswerResult
    /// Markdown with $…$ maths ("Not quite: check the sign of $-7$").
    var text: String
    /// Which check of this question it answers (1, 2, …). The page takes the
    /// field's tint away when the student edits the answer; a later check
    /// with the same result and words is still new feedback, and the number
    /// is what tells the two apart.
    var checkNumber: Int
}

/// The answer as the page reported it.
struct MathAnswerValue: Equatable {
    /// MathLive's LaTeX, with single-digit fractions and roots braced
    /// (\frac{1}{2}, not MathLive's \frac12; canvas-web answerLatex.ts).
    var latex: String
    /// MathLive's ASCIIMath reading ("(x^2-1)/(x-1)"), when it has one.
    var asciiMath: String?

    var isEmpty: Bool { latex.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
}

/// How the page draws itself; read once, when it loads (a URL query).
enum MathAnswerFieldPageStyle: Equatable {
    /// Inside the practice card: the card draws "I don't know" and the
    /// feedback's words; the page keeps only the field's tint.
    case embeddedInCard
    /// On its own: the page's own "I don't know" and feedback words.
    case standalone
    /// No field: a question on its own (setPrompt), or one formula at a
    /// time for the app to photograph (renderMath; MathPromptView.swift).
    case promptOnly

    var pageQuery: String {
        switch self {
        case .embeddedInCard: "?embedded=1"
        case .standalone: ""
        case .promptOnly: "?promptOnly=1"
        }
    }
}

/// What the field should show, as plain values. The field sends the page
/// whatever changed (MathAnswerFieldSync).
struct MathAnswerFieldConfiguration: Equatable {
    /// A new ID is a new question: the answer is emptied (then `draftLatex`
    /// put in) and the feedback taken away.
    var questionID: String
    /// The question above the field: Markdown with $…$ and $$…$$ maths. Nil hides it.
    var promptMarkdown: String?
    /// Put in the field when the page loads and when `questionID` changes,
    /// such as a draft kept while the card moved from the island to the
    /// window. Changing it at other times does nothing: while the student
    /// types, the answer is the page's.
    var draftLatex: String = ""
    /// Read-only: while the answer is being checked, or once it's final.
    var isDisabled: Bool = false
    var feedback: MathAnswerFeedback?
    /// Give the field the keyboard on each new question (in the island the
    /// panel becomes key without activating Cognify, so the user's app keeps
    /// the front). Off by default: a card that appears by itself must not
    /// take typing away from what the user is doing.
    var focusesOnNewQuestion: Bool = false
}

// MARK: - The prompt-only page's formulas

/// One formula's picture, as MathPromptView asks for it: the same formula at
/// the same size in the same style is the same picture.
struct MathFormulaKey: Hashable {
    var latex: String
    var isDisplay: Bool
    /// CSS px on the page, which become points in the picture.
    var fontSize: Double

    init(latex: String, isDisplay: Bool, fontSize: Double) {
        self.latex = latex.trimmingCharacters(in: .whitespacesAndNewlines)
        self.isDisplay = isDisplay
        self.fontSize = fontSize
    }
}

/// A renderMath command: a formula, and the ID its answer (mathRendered or mathFailed) carries.
struct MathFormulaRenderRequest: Equatable {
    var requestID: String
    var key: MathFormulaKey
}

/// Where the page drew a formula: the rect to photograph, in CSS px (= points) from the page's top left.
struct MathFormulaRenderResult: Equatable {
    var requestID: String
    var x: Double
    var y: Double
    var width: Double
    var height: Double
    /// The formula's baseline, down from the rect's top.
    var baseline: Double
    /// MathLive's reading of it ("x squared minus 1"), for VoiceOver.
    var spokenText: String
}

// MARK: - App → page

enum MathAnswerPageCommand: Equatable {
    case setPrompt(markdown: String?)
    case setValue(latex: String)
    case focus
    case clear
    case setDisabled(Bool)
    /// Nil takes the feedback away.
    case showFeedback(MathAnswerFeedback?)
    /// The prompt-only page: draw one formula, black on nothing, and say where (mathRendered or mathFailed).
    case renderMath(MathFormulaRenderRequest)

    static let protocolVersion = 1

    /// The command as the page reads it (protocol.ts HostCommand), with `v`.
    var jsonObject: [String: Any] {
        var object: [String: Any] = ["v": Self.protocolVersion]
        switch self {
        case .setPrompt(let markdown):
            object["kind"] = "setPrompt"
            object["markdown"] = markdown.map { $0 as Any } ?? NSNull()
        case .setValue(let latex):
            object["kind"] = "setValue"
            object["latex"] = latex
        case .focus:
            object["kind"] = "focus"
        case .clear:
            object["kind"] = "clear"
        case .setDisabled(let isDisabled):
            object["kind"] = "setDisabled"
            object["disabled"] = isDisabled
        case .showFeedback(let feedback):
            object["kind"] = "showFeedback"
            object["result"] = feedback.map { $0.result.rawValue as Any } ?? NSNull()
            object["text"] = feedback?.text ?? ""
        case .renderMath(let request):
            object["kind"] = "renderMath"
            object["requestId"] = request.requestID
            object["latex"] = request.key.latex
            object["isDisplay"] = request.key.isDisplay
            object["fontSize"] = request.key.fontSize
        }
        return object
    }
}

/// What the page needs to be told to go from what it shows to what's wanted.
enum MathAnswerFieldSync {
    /// - Parameters:
    ///   - shown: what the page shows now; nil when it has just loaded (or loaded again after a crash).
    ///   - desired: what it should show.
    ///   - answerToRestore: the student's own answer to `desired`'s question
    ///     from before the page reloaded; it wins over the draft.
    /// - Returns: the commands, in the order to send them (prompt, answer, disabled, feedback, focus).
    static func commands(
        from shown: MathAnswerFieldConfiguration?,
        to desired: MathAnswerFieldConfiguration,
        answerToRestore: String? = nil
    ) -> [MathAnswerPageCommand] {
        var commands: [MathAnswerPageCommand] = []
        if shown == nil || shown?.promptMarkdown != desired.promptMarkdown {
            commands.append(.setPrompt(markdown: desired.promptMarkdown))
        }
        let isNewQuestion = shown?.questionID != desired.questionID
        var feedbackOnPage = shown?.feedback
        if isNewQuestion {
            commands.append(.clear)
            feedbackOnPage = nil
            let answer = answerToRestore ?? desired.draftLatex
            if !answer.isEmpty { commands.append(.setValue(latex: answer)) }
        }
        if shown == nil || shown?.isDisabled != desired.isDisabled {
            commands.append(.setDisabled(desired.isDisabled))
        }
        if feedbackOnPage != desired.feedback {
            commands.append(.showFeedback(desired.feedback))
        }
        if isNewQuestion && desired.focusesOnNewQuestion && !desired.isDisabled {
            commands.append(.focus)
        }
        return commands
    }
}

// MARK: - Page → app

enum MathAnswerPageMessage: Equatable {
    /// The page takes commands. Height in points (CSS px at zoom 1).
    case ready(protocolVersion: Int, height: Double)
    case valueChanged(MathAnswerValue)
    /// Return or Check, with an answer that has no empty boxes left.
    case submit(MathAnswerValue)
    case dontKnow
    case heightChanged(Double)
    case focusChanged(isFocused: Bool)
    /// The prompt-only page drew renderMath's formula: where it is, to photograph.
    case mathRendered(MathFormulaRenderResult)
    /// The prompt-only page couldn't draw renderMath's formula (the app keeps its text).
    case mathFailed(requestID: String, error: String)

    /// Reads a message body from WKScriptMessage (a dictionary of NSNumbers
    /// and strings). Nil for another protocol version, an unknown kind or a
    /// missing field: the caller logs it and carries on.
    init?(body: Any) {
        guard let message = body as? [String: Any], let kind = message["kind"] as? String else { return nil }
        if let version = message["v"], (version as? NSNumber)?.intValue != MathAnswerPageCommand.protocolVersion { return nil }
        let height = (message["height"] as? NSNumber)?.doubleValue
        switch kind {
        case "ready":
            guard let height else { return nil }
            self = .ready(protocolVersion: (message["protocolVersion"] as? NSNumber)?.intValue ?? 0, height: height)
        case "valueChanged", "submit":
            guard let latex = message["latex"] as? String else { return nil }
            let asciiMath = (message["asciiMath"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            let value = MathAnswerValue(latex: latex, asciiMath: asciiMath)
            self = kind == "submit" ? .submit(value) : .valueChanged(value)
        case "dontKnow":
            self = .dontKnow
        case "heightChanged":
            guard let height else { return nil }
            self = .heightChanged(height)
        case "focusChanged":
            guard let isFocused = (message["isFocused"] as? NSNumber)?.boolValue else { return nil }
            self = .focusChanged(isFocused: isFocused)
        case "mathRendered":
            let numbers = ["x", "y", "width", "height", "baseline"].compactMap { (message[$0] as? NSNumber)?.doubleValue }
            guard let requestID = message["requestId"] as? String, numbers.count == 5, numbers[2] > 0, numbers[3] > 0 else { return nil }
            self = .mathRendered(MathFormulaRenderResult(
                requestID: requestID,
                x: numbers[0],
                y: numbers[1],
                width: numbers[2],
                height: numbers[3],
                baseline: numbers[4],
                spokenText: message["spokenText"] as? String ?? ""
            ))
        case "mathFailed":
            guard let requestID = message["requestId"] as? String else { return nil }
            self = .mathFailed(requestID: requestID, error: message["error"] as? String ?? "")
        default:
            return nil
        }
    }
}

// MARK: - Maths as plain text

/// Markdown with $…$ maths as readable plain text, for where the maths
/// can't be drawn: the practice card's feedback words (SwiftUI Text) and
/// the snapshot stand-ins. An approximation, not a renderer: common
/// symbols become their characters, \frac{a}{b} becomes a/b, x^2 becomes
/// x². Anything it doesn't know keeps its LaTeX. (The page draws the real
/// thing with MathLive; plan §7 has SwiftMath for drawing maths natively.)
enum MathAnswerReadableText {
    static func readable(fromMarkdownWithMath text: String) -> String {
        var result = ""
        var remaining = Substring(text)
        while let opening = remaining.firstIndex(where: { $0 == "$" || $0 == "\\" }) {
            result += remaining[..<opening]
            let rest = remaining[opening...]
            if let (latex, length) = mathSpan(at: rest) {
                result += readable(fromLatex: latex)
                remaining = rest.dropFirst(length)
            } else if rest.hasPrefix("\\$") {
                result += "$"
                remaining = rest.dropFirst(2)
            } else {
                result.append(rest.first!)
                remaining = rest.dropFirst()
            }
        }
        return result + remaining
    }

    /// The formula starting at `text`'s first character, and how many characters it takes with its delimiters.
    private static func mathSpan(at text: Substring) -> (latex: Substring, length: Int)? {
        for (opening, closing) in [("$$", "$$"), ("\\[", "\\]"), ("\\(", "\\)")] where text.hasPrefix(opening) {
            let body = text.dropFirst(opening.count)
            guard let closingRange = body.range(of: closing), closingRange.lowerBound > body.startIndex else { return nil }
            let latex = body[..<closingRange.lowerBound]
            return (latex, opening.count + latex.count + closing.count)
        }
        guard text.hasPrefix("$") else { return nil }
        // Inline: Pandoc's rule (as promptMarkup.ts): a non-space after the
        // opening $, a non-space before the closing one, no digit after it.
        let body = text.dropFirst()
        guard let first = body.first, !first.isWhitespace else { return nil }
        var index = body.startIndex
        while index < body.endIndex {
            let character = body[index]
            if character == "\\" {
                index = body.index(after: index)
                if index < body.endIndex { index = body.index(after: index) }
                continue
            }
            if character == "$", index > body.startIndex {
                let before = body[body.index(before: index)]
                let afterIndex = body.index(after: index)
                let after = afterIndex < body.endIndex ? body[afterIndex] : nil
                if !before.isWhitespace, !(after?.isNumber ?? false) {
                    let latex = body[..<index]
                    return (latex, 1 + latex.count + 1)
                }
            }
            index = body.index(after: index)
        }
        return nil
    }

    static func readable<S: StringProtocol>(fromLatex latex: S) -> String {
        // A whole number before a fraction is a mixed number: 1\tfrac{1}{12} reads 1 1/12, never 11/12.
        var text = String(latex).trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #"(\d)\s*\\([dt]?frac)"#, with: "$1 \\\\$2", options: .regularExpression)
        // Each pass rewrites the outermost fractions and roots; repeat for the ones inside them.
        for _ in 0..<8 {
            var rewritten = text
            for command in ["dfrac", "tfrac", "frac"] {
                rewritten = replacingCommand(command, argumentCount: 2, in: rewritten) { arguments, _ in
                    "\(groupedTerm(arguments[0]))/\(groupedTerm(arguments[1]))"
                }
            }
            rewritten = replacingCommand("sqrt", argumentCount: 1, in: rewritten) { arguments, rootIndex in
                "\(rootIndex.map(superscripted) ?? "")√\(groupedTerm(arguments[0]))"
            }
            for command in ["text", "mathrm", "mathbf", "operatorname"] {
                rewritten = replacingCommand(command, argumentCount: 1, in: rewritten) { arguments, _ in arguments[0] }
            }
            if rewritten == text { break }
            text = rewritten
        }
        text = replacingScripts(in: text)
        for (command, character) in symbolReplacements {
            text = text.replacingOccurrences(of: command, with: character)
        }
        text = text.replacingOccurrences(of: "-", with: "−")
        return text.replacingOccurrences(of: "{", with: "").replacingOccurrences(of: "}", with: "")
    }

    /// Commands as characters. Order matters: a longer name goes before a
    /// shorter one it starts with (\leq before \le, \cdots before \cdot,
    /// \left( before \left before \le).
    private static let symbolReplacements: [(String, String)] = [
        ("\\Leftrightarrow", "⇔"), ("\\leftrightarrow", "↔"), ("\\Leftarrow", "⇐"), ("\\leftarrow", "←"),
        ("\\Rightarrow", "⇒"), ("\\rightarrow", "→"), ("\\iff", "⇔"), ("\\implies", "⇒"),
        ("\\left(", "("), ("\\right)", ")"), ("\\left[", "["), ("\\right]", "]"), ("\\left|", "|"), ("\\right|", "|"),
        ("\\left", ""), ("\\right", ""),
        ("\\times", "×"), ("\\cdots", "⋯"), ("\\ldots", "…"), ("\\dots", "…"), ("\\cdot", "·"), ("\\div", "÷"), ("\\pm", "±"), ("\\mp", "∓"),
        ("\\leq", "≤"), ("\\geq", "≥"), ("\\neq", "≠"), ("\\le", "≤"), ("\\ge", "≥"), ("\\ne", "≠"),
        ("\\approx", "≈"), ("\\equiv", "≡"), ("\\propto", "∝"), ("\\infty", "∞"), ("\\int", "∫"), ("\\notin", "∉"), ("\\in", "∈"),
        ("\\sum", "∑"), ("\\prod", "∏"), ("\\partial", "∂"), ("\\nabla", "∇"),
        ("\\subseteq", "⊆"), ("\\subset", "⊂"), ("\\cup", "∪"), ("\\cap", "∩"), ("\\emptyset", "∅"),
        ("\\angle", "∠"), ("\\triangle", "△"), ("\\perp", "⊥"), ("\\parallel", "∥"), ("\\therefore", "∴"),
        ("\\to", "→"), ("\\circ", "°"), ("\\degree", "°"), ("\\%", "%"),
        ("\\pi", "π"), ("\\theta", "θ"), ("\\alpha", "α"), ("\\beta", "β"), ("\\gamma", "γ"), ("\\Delta", "Δ"), ("\\delta", "δ"),
        ("\\varepsilon", "ε"), ("\\epsilon", "ε"), ("\\lambda", "λ"), ("\\mu", "μ"), ("\\rho", "ρ"), ("\\Sigma", "Σ"), ("\\sigma", "σ"),
        ("\\varphi", "φ"), ("\\phi", "φ"), ("\\omega", "ω"), ("\\Omega", "Ω"),
        ("\\sin", "sin"), ("\\cos", "cos"), ("\\tan", "tan"), ("\\sec", "sec"), ("\\csc", "cosec"), ("\\cot", "cot"),
        ("\\ln", "ln"), ("\\log", "log"), ("\\exp", "exp"), ("\\lim", "lim"), ("\\max", "max"), ("\\min", "min"),
        ("\\quad", " "), ("\\,", " "), ("\\;", " "), ("\\ ", " "), ("\\!", ""),
    ]

    /// A fraction's or root's part in brackets when it has more than one
    /// term, so x − 1 over 2 reads (x−1)/2 and 2x over 3 reads 2x/3.
    private static func groupedTerm(_ part: String) -> String {
        let trimmed = part.trimmingCharacters(in: .whitespaces)
        let isOneTerm = !trimmed.contains(where: { "+-= ".contains($0) }) && !trimmed.contains("\\pm")
        return isOneTerm ? trimmed : "(\(trimmed))"
    }

    /// A root's index or a power as superscript characters when it has them (³√, x²), otherwise ^(…).
    private static func superscripted(_ script: String) -> String {
        script.allSatisfy { superscriptCharacters[$0] != nil } ? String(script.map { superscriptCharacters[$0]! }) : "^(\(script))"
    }

    /// `^2`, `^{-1}`, `_1` as superscript and subscript characters when
    /// they're digits (and a sign); otherwise ^(…) and _(…). One pass, after
    /// the fractions and roots, so nothing it writes is read again.
    private static func replacingScripts(in text: String) -> String {
        var output = ""
        var index = text.startIndex
        while index < text.endIndex {
            let character = text[index]
            let scriptStart = text.index(after: index)
            guard character == "^" || character == "_", scriptStart < text.endIndex else {
                output.append(character)
                index = scriptStart
                continue
            }
            let script: String
            let afterScript: String.Index
            if text[scriptStart] == "{", let group = bracedGroup(in: text, openingAt: scriptStart) {
                script = group.content.trimmingCharacters(in: .whitespaces)
                afterScript = group.end
            } else if text[scriptStart...].hasPrefix("\\circ") {
                script = "\\circ"
                afterScript = text.index(scriptStart, offsetBy: 5)
            } else if text[scriptStart] == "\\" {
                // A command as the script (x_\alpha): left for the symbol table.
                output.append(character)
                index = scriptStart
                continue
            } else {
                script = String(text[scriptStart])
                afterScript = text.index(after: scriptStart)
            }
            if script == "\\circ" {
                output += "°"
            } else if character == "^" {
                output += superscripted(script).hasPrefix("^(") ? "^(\(readable(fromLatex: script)))" : superscripted(script)
            } else if script.allSatisfy({ subscriptCharacters[$0] != nil }) {
                output += String(script.map { subscriptCharacters[$0]! })
            } else {
                output += "_(\(readable(fromLatex: script)))"
            }
            index = afterScript
        }
        return output
    }

    private static let superscriptCharacters: [Character: Character] = [
        "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻", "+": "⁺", "n": "ⁿ",
    ]

    private static let subscriptCharacters: [Character: Character] = [
        "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
    ]

    /// `\name[optional]{a}{b}` (nested braces allowed; \frac12 takes one
    /// character per argument) replaced by `transform([a, b], optional)`,
    /// at every occurrence. What's inside the arguments is left for the next pass.
    private static func replacingCommand(_ name: String, argumentCount: Int, in text: String, transform: ([String], String?) -> String) -> String {
        let command = "\\\(name)"
        var output = ""
        var searchStart = text.startIndex
        while let commandRange = text.range(of: command, range: searchStart..<text.endIndex) {
            // \text but not \textbf: the command must end where its name does.
            if commandRange.upperBound < text.endIndex, text[commandRange.upperBound].isLetter {
                output += text[searchStart..<commandRange.upperBound]
                searchStart = commandRange.upperBound
                continue
            }
            var arguments: [String] = []
            var optionalArgument: String?
            var cursor = commandRange.upperBound
            if cursor < text.endIndex, text[cursor] == "[", let closing = text[cursor...].firstIndex(of: "]") {
                optionalArgument = String(text[text.index(after: cursor)..<closing])
                cursor = text.index(after: closing)
            }
            while arguments.count < argumentCount, cursor < text.endIndex {
                if text[cursor] == "{", let group = bracedGroup(in: text, openingAt: cursor) {
                    arguments.append(group.content)
                    cursor = group.end
                } else if text[cursor].isWhitespace {
                    cursor = text.index(after: cursor)
                } else if text[cursor] == "\\" || text[cursor] == "}" {
                    break
                } else {
                    arguments.append(String(text[cursor]))
                    cursor = text.index(after: cursor)
                }
            }
            output += text[searchStart..<commandRange.lowerBound]
            if arguments.count == argumentCount {
                output += transform(arguments, optionalArgument)
                searchStart = cursor
            } else {
                output += text[commandRange]
                searchStart = commandRange.upperBound
            }
        }
        return output + text[searchStart...]
    }

    /// The content of the `{…}` group opening at `openingIndex`, and the index after its closing brace.
    private static func bracedGroup(in text: String, openingAt openingIndex: String.Index) -> (content: String, end: String.Index)? {
        var depth = 0
        var index = openingIndex
        while index < text.endIndex {
            switch text[index] {
            case "{":
                depth += 1
            case "}":
                depth -= 1
                if depth == 0 {
                    return (String(text[text.index(after: openingIndex)..<index]), text.index(after: index))
                }
            case "\\":
                // An escaped brace is content, not structure.
                let next = text.index(after: index)
                if next < text.endIndex { index = next }
            default:
                break
            }
            index = text.index(after: index)
        }
        return nil
    }
}
