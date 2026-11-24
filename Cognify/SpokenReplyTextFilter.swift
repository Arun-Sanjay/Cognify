//
//  SpokenReplyTextFilter.swift
//  Cognify
//
//  Decides which of a voice reply's streamed text is spoken. Three stages,
//  in this order. Each works on arbitrary stream chunks: ordinary text passes
//  straight through (speech can start immediately), and only what a stage
//  can't decide yet is held back.
//
//  1. Code blocks. Fenced code blocks (``` or ~~~, any length) are shown in
//     the chat but never read aloud: a file Claude writes for the user (a
//     README, a script) would otherwise be read out in full. Only a line that
//     starts with backticks or tildes is held until it's clear whether it
//     opens a fence. First, so a "[[" or "[" inside code never holds anything.
//
//  2. Marker-shaped text (`MarkerShapedTextSpeechFilter`). The bridge strips
//     every marker it knows, but text that only looks like a marker reaches
//     the app as plain text. In Curzor (2026-11-12) Claude wrote canvas marks
//     without `draw:` (`[[box 5,1,925,230,1075,290|Start state]]`); the bridge
//     let them through and the voice read out every coordinate, and that audio
//     was so long it closed the TTS socket and the rest of the reply was never
//     spoken (see `ElevenLabsStreamingSpeechPlayer.maximumTTSMessageBytes`).
//     Text after "[[" is held until "]]": a marker-shaped span is dropped,
//     anything else is spoken without its brackets (a wiki link "[[Daily
//     note]]" is spoken as "Daily note").
//
//  3. Citations (Phase 6) are markdown links to a project's materials,
//     `[Kurose & Ross, p. 245](cite:m3?page=245)`: the link text is spoken, the
//     target never is. They're taken out here, before sentence splitting,
//     because the speech player's own link cleanup works per sentence and
//     "p. 245" ends a sentence in the middle of the link. Last, because it
//     needs the single "[" the marker stage lets through, and a wiki link's
//     text can hold a citation.
//
//  What gets through is cut into sentences by `SpokenSentenceSplitter`, at
//  the end of this file, which both speech players share. Also there:
//  `VoiceTimedDeliveries`, what a reply shows in step with its voice that
//  must still be shown if the voice stops first (a tutor card).
//

import Foundation

nonisolated struct SpokenReplyTextFilter {
    /// The fence that opened the current code block ("```", "````", "~~~"…).
    private var openFence: String?
    /// The current line so far.
    private var currentLine = ""
    /// Text from the current line held back because it might open a fence.
    private var heldBackText = ""
    /// The second stage: what the fence stage lets through, without marker-shaped "[[…]]" spans.
    private var markerShapedTextFilter = MarkerShapedTextSpeechFilter()
    /// The third stage: what the marker stage lets through, with citation links reduced to their text.
    private var citationLinkFilter = CitationLinkSpeechFilter()

    /// Feeds a chunk of reply text; returns the part to speak now.
    mutating func speakableText(from textDelta: String) -> String {
        let textWithoutCodeBlocks = textOutsideCodeBlocks(from: textDelta)
        let textWithoutMarkers = markerShapedTextFilter.speakableText(from: textWithoutCodeBlocks)
        return citationLinkFilter.speakableText(from: textWithoutMarkers)
    }

    /// At the end of the reply: anything still held back that is speech.
    mutating func finish() -> String {
        let lastTextOutsideCodeBlocks = finishCodeBlockStage()
        let lastTextWithoutMarkers = markerShapedTextFilter.speakableText(from: lastTextOutsideCodeBlocks)
            + markerShapedTextFilter.finish()
        let speakable = citationLinkFilter.speakableText(from: lastTextWithoutMarkers) + citationLinkFilter.finish()
        markerShapedTextFilter = MarkerShapedTextSpeechFilter()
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

/// Keeps marker-shaped "[[…]]" text out of speech. The bridge removes every
/// marker it can parse, so what arrives here is text that only looks like one:
/// a canvas mark written without `draw:` (`[[box 5,1,925,230,1075,290|Start
/// state]]`), or a marker the bridge doesn't know. Read aloud, that is a run
/// of coordinates ("five, one, nine hundred twenty-five…").
///
/// After "[[" the text is held until "]]". Then the span is dropped when its
/// content is marker-shaped (`isMarkerShaped`); anything else is spoken
/// without its brackets, so a wiki link "[[Daily note]]" is "Daily note".
/// A line break, or a span that runs past `maximumHeldCharacters`, lets the
/// held text go as it was: a stray "[[" must not swallow the rest of the
/// reply (the bridge holds its own markers to one line and a few hundred
/// characters in the same way, `replyMarkers.ts`).
/// Only a "[" is held otherwise, for one character, to see whether a second follows.
nonisolated struct MarkerShapedTextSpeechFilter {
    private enum State {
        case passing
        /// After one "[": "[[" if the next character is another.
        case afterOneOpeningBracket
        /// After "[[": everything since, up to and including any "]]" that closes it.
        case inDoubleBracketSpan(heldContent: String)
    }

    /// A held span this long without "]]" isn't a marker; it's spoken as it was.
    static let maximumHeldCharacters = 600

    /// The bridge's marker words, each followed by a colon (`[[point:…]]`,
    /// `[[draw:…]]`), the tutor's too (`[[practice:item-id]]` puts a card up,
    /// `[[hint:2]]` names the hint level a reply used; `replyMarkers.ts`).
    private static let markerWordPattern = #"^\s*(point|guide|step|canvas|draw|lesson|practice|hint)\s*:"#
    /// A canvas mark written without `draw:`: its verb, then a number (`box 5,1,…`, `arrow-to 3,1,…`).
    private static let markVerbFollowedByNumberPattern = #"^\s*(box|circle|line|label|arrow-to)\s*[-+]?\d"#
    /// Three or more numbers in a row, separated by commas: coordinates, whatever came before them.
    private static let threeCommaSeparatedNumbersPattern = #"[-+]?\d+(\.\d+)?\s*,\s*[-+]?\d+(\.\d+)?\s*,\s*[-+]?\d+(\.\d+)?"#

    private var state = State.passing

    mutating func speakableText(from text: String) -> String {
        var speakable = ""
        for character in text {
            speakable += consume(character)
        }
        return speakable
    }

    /// At the end of the reply. A span cut off before its "]]" is dropped if
    /// it's marker-shaped so far (a marker the reply ended in the middle of,
    /// as the bridge drops its own unfinished markers); anything else goes
    /// out as it was, so a lone "[[" never loses the words after it.
    mutating func finish() -> String {
        defer { state = .passing }
        switch state {
        case .passing:
            return ""
        case .afterOneOpeningBracket:
            return "["
        case .inDoubleBracketSpan(let heldContent):
            return Self.isMarkerShaped(heldContent) ? "" : "[[" + heldContent
        }
    }

    /// Whether a "[[…]]" span's content (without the brackets) is a marker
    /// rather than words: it starts with a marker word and a colon, starts
    /// with a canvas mark's verb and a number, or holds three or more
    /// comma-separated numbers.
    static func isMarkerShaped(_ spanContent: String) -> Bool {
        [markerWordPattern, markVerbFollowedByNumberPattern, threeCommaSeparatedNumbersPattern].contains { pattern in
            spanContent.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
        }
    }

    private mutating func consume(_ character: Character) -> String {
        switch state {
        case .passing:
            if character == "[" {
                state = .afterOneOpeningBracket
                return ""
            }
            return String(character)

        case .afterOneOpeningBracket:
            if character == "[" {
                state = .inDoubleBracketSpan(heldContent: "")
                return ""
            }
            // A single "[" (a citation, a markdown link, "a[0]"): passed on with this character.
            state = .passing
            return "[" + String(character)

        case .inDoubleBracketSpan(let heldContent):
            if character == "\n" {
                state = .passing
                return "[[" + heldContent + "\n"
            }
            let extendedContent = heldContent + String(character)
            if extendedContent.hasSuffix("]]") {
                state = .passing
                let spanContent = String(extendedContent.dropLast(2))
                return Self.isMarkerShaped(spanContent) ? "" : spanContent
            }
            guard extendedContent.count < Self.maximumHeldCharacters else {
                state = .passing
                return "[[" + extendedContent
            }
            state = .inDoubleBracketSpan(heldContent: extendedContent)
            return ""
        }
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

/// Cuts what the filter lets through into sentences for the speech players,
/// and cleans each sentence for speaking. Both voices use it: the English
/// one (`ElevenLabsStreamingSpeechPlayer`) and the Kannada one
/// (`ElevenLabsDialogueSpeechPlayer`), so a reply is split the same way in
/// every language.
nonisolated enum SpokenSentenceSplitter {
    /// A sentence ends at . ! ? … or a Devanagari danda (। or ॥, how Hindi
    /// ends a sentence), with any closing quotes or brackets, followed by
    /// whitespace; or at a line break. Without the dandas a Hindi sentence
    /// would wait for `maximumCharactersWithoutBoundary` or a newline.
    /// Kannada uses the full stop, so it needs nothing extra.
    private static let sentenceBoundaryRegex = try! NSRegularExpression(pattern: #"[.!?…।॥]["'”’)\]]*\s+|\n+"#)
    static let maximumCharactersWithoutBoundary = 220

    /// Where the first complete sentence in `text` ends, or nil while it's
    /// still being written. Very long runs without punctuation are cut at a
    /// comma or space so speech never waits too long.
    static func indexAfterFirstSentenceBoundary(in text: String) -> String.Index? {
        let fullRange = NSRange(text.startIndex..., in: text)
        if let boundaryMatch = sentenceBoundaryRegex.firstMatch(in: text, range: fullRange),
           let matchRange = Range(boundaryMatch.range, in: text) {
            return matchRange.upperBound
        }

        guard text.count > maximumCharactersWithoutBoundary else { return nil }
        let searchableText = text.prefix(maximumCharactersWithoutBoundary)
        if let lastCommaIndex = searchableText.lastIndex(of: ",") {
            return text.index(after: lastCommaIndex)
        }
        if let lastSpaceIndex = searchableText.lastIndex(of: " ") {
            return text.index(after: lastSpaceIndex)
        }
        return nil
    }

    /// The persona already writes voice replies as plain speech; this is a
    /// safety net so stray markdown is never read aloud.
    static func makeTextSpeakable(_ rawText: String) -> String {
        var speakableText = rawText
        // [link text](url) → link text
        speakableText = speakableText.replacingOccurrences(
            of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression
        )
        // Code fences and inline code markers, emphasis, heading hashes, list bullets.
        speakableText = speakableText.replacingOccurrences(of: "```", with: "")
        speakableText = speakableText.replacingOccurrences(of: #"[`*_#]"#, with: "", options: .regularExpression)
        speakableText = speakableText.replacingOccurrences(
            of: #"(?m)^\s*([-•]|\d+\.)\s+"#, with: "", options: .regularExpression
        )
        return speakableText.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

// MARK: - Shown with the voice, never lost with it

/// Things a spoken reply shows at their place in the voice that must still
/// happen when the voice stops before it gets there. A tutor card is one: the
/// bridge sends a turn's card once (practice_item), at its place in the text,
/// and the app holds it until the voice reaches that sentence, like a point.
/// The players drop a cue they never reached (a stop, the talk key, a new
/// message, an interrupted or failed turn), which is right for a point but
/// would lose the open problem: the student would have nothing to answer.
///
/// So each waits here as well as in the player's cue: its cue takes it (and
/// any added before it that are still waiting, in order), and a stop takes
/// everything left. Each is taken once, so a cue that runs after a stop has
/// already taken its card does nothing (an old card never lands on a newer one).
nonisolated struct VoiceTimedDeliveries<Item> {
    private var waitingItems: [(token: Int, item: Item)] = []
    private var nextToken = 0

    var isEmpty: Bool { waitingItems.isEmpty }
    var count: Int { waitingItems.count }

    /// Adds one, waiting for the voice. Returns the token its cue passes to `take(through:)`.
    mutating func add(_ item: Item) -> Int {
        let token = nextToken
        nextToken += 1
        waitingItems.append((token, item))
        return token
    }

    /// The voice reached this one: it, and every one added before it that's
    /// still waiting, in their order. Empty once a stop has taken it.
    mutating func take(through token: Int) -> [Item] {
        guard let position = waitingItems.firstIndex(where: { $0.token == token }) else { return [] }
        let takenItems = waitingItems[...position].map(\.item)
        waitingItems.removeSubrange(...position)
        return takenItems
    }

    /// The voice stopped before reaching them: all that are still waiting, in order.
    mutating func takeAll() -> [Item] {
        let takenItems = waitingItems.map(\.item)
        waitingItems = []
        return takenItems
    }
}
