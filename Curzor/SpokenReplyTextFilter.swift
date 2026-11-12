//
//  SpokenReplyTextFilter.swift
//  Curzor
//
//  Decides which of a voice reply's streamed text is spoken. Fenced code
//  blocks (``` or ~~~, any length) are shown in the chat but never read
//  aloud: a file Claude writes for the user (a README, a script) would
//  otherwise be read out in full.
//
//  Works on arbitrary stream chunks. Ordinary text passes straight through
//  (speech can start immediately); only a line that starts with backticks or
//  tildes is held until it's clear whether it opens a fence.
//
//  Citations (Phase 6) are markdown links to a project's materials,
//  `[Kurose & Ross, p. 245](cite:m3?page=245)`: the link text is spoken, the
//  target never is. They're taken out here, before sentence splitting,
//  because the speech player's own link cleanup works per sentence and
//  "p. 245" ends a sentence in the middle of the link.
//

import Foundation

nonisolated struct SpokenReplyTextFilter {
    /// The fence that opened the current code block ("```", "````", "~~~"…).
    private var openFence: String?
    /// The current line so far.
    private var currentLine = ""
    /// Text from the current line held back because it might open a fence.
    private var heldBackText = ""
    /// The second stage: what the fence stage lets through, with citation links reduced to their text.
    private var citationLinkFilter = CitationLinkSpeechFilter()

    /// Feeds a chunk of reply text; returns the part to speak now.
    mutating func speakableText(from textDelta: String) -> String {
        citationLinkFilter.speakableText(from: textOutsideCodeBlocks(from: textDelta))
    }

    /// At the end of the reply: anything still held back that is speech.
    mutating func finish() -> String {
        let lastTextOutsideCodeBlocks = finishCodeBlockStage()
        let speakable = citationLinkFilter.speakableText(from: lastTextOutsideCodeBlocks) + citationLinkFilter.finish()
        citationLinkFilter = CitationLinkSpeechFilter()
        return speakable
    }

    // MARK: Code blocks

    private mutating func textOutsideCodeBlocks(from textDelta: String) -> String {
        var speakable = ""
        for character in textDelta {
            if character == "\n" {
                speakable += endLine()
                continue
            }
            currentLine.append(character)
            if openFence != nil { continue }
            if Self.mightOpenFence(currentLine) {
                heldBackText.append(character)
            } else {
                speakable += heldBackText
                speakable.append(character)
                heldBackText = ""
            }
        }
        return speakable
    }

    /// At the end of the reply: anything still held back that wasn't a fence.
    private mutating func finishCodeBlockStage() -> String {
        defer {
            currentLine = ""
            heldBackText = ""
            openFence = nil
        }
        guard openFence == nil, Self.fenceMarker(in: currentLine) == nil else { return "" }
        return heldBackText
    }

    private mutating func endLine() -> String {
        defer {
            currentLine = ""
            heldBackText = ""
        }
        let trimmedLine = currentLine.trimmingCharacters(in: .whitespaces)
        if let openFence {
            // A closing fence: the same character, at least as long, nothing after it.
            if trimmedLine.hasPrefix(openFence), trimmedLine.allSatisfy({ $0 == openFence.first }) {
                self.openFence = nil
            }
            return ""
        }
        if let fenceMarker = Self.fenceMarker(in: currentLine) {
            openFence = fenceMarker
            return ""
        }
        return heldBackText + "\n"
    }

    /// The run of 3+ backticks or tildes a line starts with (after up to three spaces), if any.
    private static func fenceMarker(in line: String) -> String? {
        let withoutIndent = line.drop(while: { $0 == " " })
        guard line.count - withoutIndent.count <= 3, let fenceCharacter = withoutIndent.first,
              fenceCharacter == "`" || fenceCharacter == "~" else { return nil }
        let marker = withoutIndent.prefix(while: { $0 == fenceCharacter })
        return marker.count >= 3 ? String(marker) : nil
    }

    /// True while the line so far is only indentation and fence characters
    /// (too short to tell yet), or already opens a fence.
    private static func mightOpenFence(_ lineSoFar: String) -> Bool {
        if fenceMarker(in: lineSoFar) != nil { return true }
        let withoutIndent = lineSoFar.drop(while: { $0 == " " })
        guard let firstCharacter = withoutIndent.first, firstCharacter == "`" || firstCharacter == "~" else {
            return withoutIndent.isEmpty
        }
        return withoutIndent.allSatisfy { $0 == firstCharacter }
    }
}

/// Speaks a citation link's text and drops its target: `[Kurose & Ross, p.
/// 245](cite:m3?page=245)` becomes "Kurose & Ross, p. 245". Other links pass
/// through as they are (the speech player keeps their text). Only a `[`
/// holds text back, until it's clear whether a citation follows; a line
/// break, or a bracket that runs on too long, lets it go as it was.
nonisolated struct CitationLinkSpeechFilter {
    private enum State {
        case passing
        /// After "[": the link text so far.
        case inLinkText(linkText: String)
        /// After "]": waiting to see whether "(" follows.
        case afterLinkText(linkText: String)
        /// After "](": the target so far (still possibly "cite:…").
        case inTarget(linkText: String, target: String)
    }

    private static let citationScheme = "cite:"
    /// Brackets longer than this aren't a citation's text; they're spoken as they are.
    private static let maximumHeldCharacters = 300

    private var state = State.passing

    mutating func speakableText(from text: String) -> String {
        var speakable = ""
        for character in text {
            speakable += consume(character)
        }
        return speakable
    }

    /// At the end of the reply: a citation cut off mid-target still speaks its text; anything else as it was.
    mutating func finish() -> String {
        defer { state = .passing }
        switch state {
        case .passing:
            return ""
        case .inLinkText(let linkText):
            return "[" + linkText
        case .afterLinkText(let linkText):
            return "[" + linkText + "]"
        case .inTarget(let linkText, let target):
            return Self.isCitationTarget(target) ? linkText : "[" + linkText + "](" + target
        }
    }

    private mutating func consume(_ character: Character) -> String {
        switch state {
        case .passing:
            if character == "[" {
                state = .inLinkText(linkText: "")
                return ""
            }
            return String(character)

        case .inLinkText(let linkText):
            switch character {
            case "]":
                state = .afterLinkText(linkText: linkText)
                return ""
            case "[":
                // Not a link after all (or a nested bracket): what was held goes out, a new one starts.
                state = .inLinkText(linkText: "")
                return "[" + linkText
            case "\n":
                state = .passing
                return "[" + linkText + "\n"
            default:
                guard linkText.count < Self.maximumHeldCharacters else {
                    state = .passing
                    return "[" + linkText + String(character)
                }
                state = .inLinkText(linkText: linkText + String(character))
                return ""
            }

        case .afterLinkText(let linkText):
            if character == "(" {
                state = .inTarget(linkText: linkText, target: "")
                return ""
            }
            // Brackets without a link: spoken as written, and this character is looked at afresh.
            state = .passing
            return "[" + linkText + "]" + consume(character)

        case .inTarget(let linkText, let target):
            if character == ")" {
                state = .passing
                return Self.isCitationTarget(target) ? linkText : "[" + linkText + "](" + target + ")"
            }
            let extendedTarget = target + String(character)
            let couldStillBeCitation = Self.isCitationTarget(extendedTarget) || Self.citationScheme.hasPrefix(extendedTarget.lowercased())
            if character == "\n" || !couldStillBeCitation {
                state = .passing
                return "[" + linkText + "](" + extendedTarget
            }
            guard extendedTarget.count < Self.maximumHeldCharacters else {
                // A citation whose target never closes: its text is all that's spoken.
                state = .passing
                return linkText
            }
            state = .inTarget(linkText: linkText, target: extendedTarget)
            return ""
        }
    }

    private static func isCitationTarget(_ target: String) -> Bool {
        target.lowercased().hasPrefix(citationScheme)
    }
}
