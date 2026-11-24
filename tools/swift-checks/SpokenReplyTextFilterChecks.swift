//
//  SpokenReplyTextFilterChecks.swift
//  Cognify swift-checks
//
//  Offline checks for SpokenReplyTextFilter: which of a voice reply's text is
//  spoken. There is no Swift test target (the app is built only in Xcode, and
//  xcodebuild from the terminal is off limits), so run.sh compiles this file
//  together with Cognify/SpokenReplyTextFilter.swift into a small program and
//  runs it. Exit status 0 means every check passed.
//
//  Every case is fed at several chunk sizes (1, 2 and 5 characters, and the
//  whole text at once). The filter streams, and a stage that only works when
//  "[[" and "]]" arrive in the same chunk would still pass a whole-text check.
//
//  The main case is the real reply that lost its voice in Curzor
//  (2026-11-12, fixtures/state-space-tree-raw-reply.txt): canvas marks written
//  without "draw:" reached the voice, which read out every coordinate.
//
//  Also `VoiceTimedDeliveries` (the same file): a tutor card timed to the voice
//  is shown when the voice gets there, or at once when the voice stops first,
//  and never twice (review finding voice-1: a stopped reply lost its card).
//

import Foundation

@main
struct SpokenReplyTextFilterChecks {
    /// nil feeds the whole reply in one chunk.
    static let chunkCharacterCounts: [Int?] = [1, 2, 5, nil]

    static func main() {
        var checkRecorder = CheckRecorder()

        checkTheFailingCurzorReply(&checkRecorder)
        checkWikiLinks(&checkRecorder)
        checkOtherMarkerShapes(&checkRecorder)
        checkTutorMarkers(&checkRecorder)
        checkCodeFences(&checkRecorder)
        checkCitationLinks(&checkRecorder)
        checkSingleBrackets(&checkRecorder)
        checkLoneDoubleBrackets(&checkRecorder)
        checkVoiceTimedDeliveries(&checkRecorder)

        print("")
        print("\(checkRecorder.passedCount) passed, \(checkRecorder.failedCount) failed")
        exit(checkRecorder.failedCount == 0 ? 0 : 1)
    }

    // MARK: Cases

    static func checkTheFailingCurzorReply(_ checkRecorder: inout CheckRecorder) {
        let fixtureURL = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appendingPathComponent("fixtures/state-space-tree-raw-reply.txt")
        guard let rawReplyText = try? String(contentsOf: fixtureURL, encoding: .utf8) else {
            checkRecorder.record("the failing Curzor reply", failure: "couldn't read \(fixtureURL.path)")
            return
        }

        // Independent of the filter: every "[[…]]" in this reply is a marker, removed in one go.
        let replyWithoutMarkers = rawReplyText.replacingOccurrences(
            of: #"\[\[[^\]\n]*\]\]"#, with: "", options: .regularExpression
        )
        // The explanation the user should have heard, sentence by sentence.
        let explanationSentences = [
            "Okay, let me sketch it.",
            "The box at the top is the start state.",
            "From there you try a move, and that move leads left to a new state.",
            "This box is that state.",
            "A different move leads right.",
            "That's another state.",
            "Each state branches again, like this.",
            "And again.",
            "Same on the right.",
            "And the last one.",
            "These are the new states at the bottom.",
            "One of them is the goal.",
            "And one is a dead end.",
            "So that's a state space tree.",
            "Every box is one possible situation in your problem, and the top one is where you begin.",
            "Every line is a single legal move that takes you from one situation to the next.",
            "You keep branching until you hit a goal or a dead end.",
            "Solving the problem just means finding a path from the top down to a goal.",
            "Search algorithms like depth-first or breadth-first are different ways of walking this tree.",
        ]

        var spokenTextsByChunking: [String] = []
        for chunkCharacterCount in chunkCharacterCounts {
            let checkName = "the failing Curzor reply, \(describe(chunkCharacterCount))"
            let spoken = spokenText(of: rawReplyText, chunkCharacterCount: chunkCharacterCount)
            spokenTextsByChunking.append(spoken)
            var failures: [String] = []
            for forbiddenText in ["[[", "]]", "|"] where spoken.contains(forbiddenText) {
                failures.append("speaks \"\(forbiddenText)\"")
            }
            // The reply's own words hold no digits: every number in it is a coordinate.
            if spoken.range(of: #"\d"#, options: .regularExpression) != nil {
                failures.append("speaks a number (a coordinate)")
            }
            // The marks' labels and the canvas title are drawn, not said.
            for markerLabel in ["Start state", "Goal", "Dead end", "State space tree"] where spoken.contains(markerLabel) {
                failures.append("speaks the marker label \"\(markerLabel)\"")
            }
            for sentence in explanationSentences where !spoken.contains(sentence) {
                failures.append("lost the sentence \"\(sentence)\"")
            }
            if spoken != replyWithoutMarkers {
                failures.append("differs from the reply with its markers removed:\n      got:      \(quoted(spoken))\n      expected: \(quoted(replyWithoutMarkers))")
            }
            checkRecorder.record(checkName, failures: failures)
        }

        let wholeReplySpokenText = spokenTextsByChunking.last ?? ""
        print("")
        print("  Spoken text of the failing reply (\(rawReplyText.count) characters in, \(wholeReplySpokenText.count) spoken):")
        print("  \(quoted(wholeReplySpokenText))")
        print("")
    }

    static func checkWikiLinks(_ checkRecorder: inout CheckRecorder) {
        checkSpokenText(
            "a wiki link is spoken without its brackets",
            replyText: "Open [[Daily note]] and add today's plan.",
            expectedSpokenText: "Open Daily note and add today's plan.",
            &checkRecorder
        )
        // "line" is a mark verb, but only a number after it makes it a mark.
        checkSpokenText(
            "a wiki link starting with a mark verb but no number",
            replyText: "That's in [[Line of best fit]], near the end.",
            expectedSpokenText: "That's in Line of best fit, near the end.",
            &checkRecorder
        )
    }

    static func checkOtherMarkerShapes(_ checkRecorder: inout CheckRecorder) {
        checkSpokenText(
            "marker words with a colon are dropped",
            replyText: "Here. [[point:1,1,200,300|Export]]Then [[draw:node a|Client]]and [[step:add|Open Settings]]done.[[lesson:passed]]",
            expectedSpokenText: "Here. Then and done.",
            &checkRecorder
        )
        checkSpokenText(
            "mark verbs followed by a number are dropped",
            replyText: "Look here [[arrow-to 5,1,250,190|This one]]and here [[circle 5,1,10,20,30,40]]and here.",
            expectedSpokenText: "Look here and here and here.",
            &checkRecorder
        )
        checkSpokenText(
            "three comma-separated numbers are dropped, whatever comes first",
            replyText: "It's there [[spot at 10, 20, 30]] on the left.",
            expectedSpokenText: "It's there  on the left.",
            &checkRecorder
        )
        checkSpokenText(
            "a marker cut off by the end of the reply is dropped",
            replyText: "That's the whole tree. [[box 5,1,925,230",
            expectedSpokenText: "That's the whole tree. ",
            &checkRecorder
        )
    }

    /// The tutor's markers (Phase 5). The bridge strips both, so these only
    /// reach the voice half-written or in a shape it didn't parse; either way
    /// an item ID or a hint level must never be read out.
    static func checkTutorMarkers(_ checkRecorder: inout CheckRecorder) {
        checkSpokenText(
            "a practice marker is dropped",
            replyText: "Try this one on the card. [[practice:alg-linear-equations-item-07]]Take your time.",
            expectedSpokenText: "Try this one on the card. Take your time.",
            &checkRecorder
        )
        checkSpokenText(
            "a hint marker is dropped",
            replyText: "Look at the denominator first.[[hint:2]] What do both sides share?",
            expectedSpokenText: "Look at the denominator first. What do both sides share?",
            &checkRecorder
        )
        checkSpokenText(
            "tutor markers with spaces and capitals are dropped",
            replyText: "Here.[[ Practice : frac-add-03 ]] And [[HINT:1]]that's it.",
            expectedSpokenText: "Here. And that's it.",
            &checkRecorder
        )
        checkSpokenText(
            "a practice marker cut off by the end of the reply is dropped",
            replyText: "Your turn now. [[practice:trig-ratio",
            expectedSpokenText: "Your turn now. ",
            &checkRecorder
        )
        checkSpokenText(
            "a hint marker cut off by the end of the reply is dropped",
            replyText: "Almost there. [[hint:",
            expectedSpokenText: "Almost there. ",
            &checkRecorder
        )
        // Only the word and its colon make a marker: the words alone are a wiki link.
        checkSpokenText(
            "wiki links named Practice or Hint are still spoken",
            replyText: "Open [[Practice set 3]] and [[Hints for chapter 2]] tonight.",
            expectedSpokenText: "Open Practice set 3 and Hints for chapter 2 tonight.",
            &checkRecorder
        )
    }

    static func checkCodeFences(_ checkRecorder: inout CheckRecorder) {
        checkSpokenText(
            "a fenced code block is still left out (markers inside it too)",
            replyText: "Here's the script.\n```bash\necho \"[[box 5,1,2,3]]\"\nls -la\n```\nRun it from the project folder.",
            expectedSpokenText: "Here's the script.\nRun it from the project folder.",
            &checkRecorder
        )
        checkSpokenText(
            "a tilde fence is still left out",
            replyText: "The config:\n~~~json\n{\"a\": [1, 2, 3]}\n~~~\nThat's all of it.",
            expectedSpokenText: "The config:\nThat's all of it.",
            &checkRecorder
        )
    }

    static func checkCitationLinks(_ checkRecorder: inout CheckRecorder) {
        checkSpokenText(
            "a citation link is still spoken as its text",
            replyText: "TCP halves its window after a loss [Kurose, p. 245](cite:m3?page=260), then grows it again.",
            expectedSpokenText: "TCP halves its window after a loss Kurose, p. 245, then grows it again.",
            &checkRecorder
        )
        checkSpokenText(
            "a citation inside a wiki link is spoken as its text",
            replyText: "See [[the [Kurose, p. 245](cite:m3?page=260) summary]] for more.",
            expectedSpokenText: "See the Kurose, p. 245 summary for more.",
            &checkRecorder
        )
    }

    static func checkSingleBrackets(_ checkRecorder: inout CheckRecorder) {
        checkSpokenText(
            "single brackets pass as they are",
            replyText: "Arrays start at a[0], and [this] stays as written.",
            expectedSpokenText: "Arrays start at a[0], and [this] stays as written.",
            &checkRecorder
        )
    }

    static func checkLoneDoubleBrackets(_ checkRecorder: inout CheckRecorder) {
        checkSpokenText(
            "a lone \"[[\" that never closes goes out as it was at the end",
            replyText: "To link a note in Obsidian, type [[ and then its name.",
            expectedSpokenText: "To link a note in Obsidian, type [[ and then its name.",
            &checkRecorder
        )
        checkSpokenText(
            "a lone \"[[\" is let go at a line break",
            replyText: "Type [[ to start a link.\nThen pick the note.",
            expectedSpokenText: "Type [[ to start a link.\nThen pick the note.",
            &checkRecorder
        )

        // No line break and no "]]": the held text goes out after about 600
        // characters, while the reply is still streaming, not at its end.
        let longSentence = "This sentence keeps going so the held text grows past the limit. "
        let longReplyText = "Start with [[ and keep talking. " + String(repeating: longSentence, count: 12)
        for chunkCharacterCount in chunkCharacterCounts {
            var filter = SpokenReplyTextFilter()
            var spokenBeforeTheEnd = ""
            for chunk in chunks(of: longReplyText, characterCount: chunkCharacterCount) {
                spokenBeforeTheEnd += filter.speakableText(from: chunk)
            }
            let spoken = spokenBeforeTheEnd + filter.finish()
            var failures: [String] = []
            if !spokenBeforeTheEnd.contains("[[ and keep talking.") {
                failures.append("held the text after \"[[\" until the reply ended")
            }
            if spoken != longReplyText {
                failures.append("changed the text:\n      got:      \(quoted(spoken))\n      expected: \(quoted(longReplyText))")
            }
            checkRecorder.record("a lone \"[[\" is let go after about 600 characters, \(describe(chunkCharacterCount))", failures: failures)
        }
    }

    // MARK: Shown with the voice, never lost with it

    /// A stand-in for a speech player's cues, as both real players treat them:
    /// a cue runs when the voice reaches its sentence, and a stop drops every
    /// cue it hasn't reached (`resetSpeechCues`, `takeAllRemainingCues`).
    final class StandInVoice {
        private var cuesNotReached: [() -> Void] = []
        func runWhenSpeechReachesCurrentText(_ action: @escaping () -> Void) { cuesNotReached.append(action) }
        func reachNextCue() { if !cuesNotReached.isEmpty { cuesNotReached.removeFirst()() } }
        func stopImmediately() { cuesNotReached = [] }
    }

    /// The coordinator's part, as CompanionCoordinator does it: a card waits
    /// for its sentence in the voice and in the deliveries; a stop shows what's left.
    final class StandInCoordinator {
        let voice = StandInVoice()
        var cardsWaitingForVoice = VoiceTimedDeliveries<String>()
        private(set) var shownCards: [String] = []

        func practiceItemArrived(_ card: String) {
            let token = cardsWaitingForVoice.add(card)
            voice.runWhenSpeechReachesCurrentText { [weak self] in
                guard let self else { return }
                self.shownCards += self.cardsWaitingForVoice.take(through: token)
            }
        }

        func stopSpeakingImmediately() {
            voice.stopImmediately()
            shownCards += cardsWaitingForVoice.takeAll()
        }
    }

    static func checkVoiceTimedDeliveries(_ checkRecorder: inout CheckRecorder) {
        do {
            let coordinator = StandInCoordinator()
            coordinator.practiceItemArrived("B")
            let shownBeforeTheSentence = coordinator.shownCards
            coordinator.voice.reachNextCue()
            coordinator.stopSpeakingImmediately()
            checkRecorder.record("a card shows when the voice reaches its sentence, once", failures:
                shownBeforeTheSentence == [] && coordinator.shownCards == ["B"] ? [] : ["before: \(shownBeforeTheSentence), after: \(coordinator.shownCards)"])
        }
        do {
            // The finding: fn (or a new message, or an interrupted turn) stops the voice before the card's sentence.
            let coordinator = StandInCoordinator()
            coordinator.practiceItemArrived("B")
            coordinator.stopSpeakingImmediately()
            coordinator.voice.reachNextCue()
            checkRecorder.record("a card the voice never reached shows when the voice stops", failures:
                coordinator.shownCards == ["B"] ? [] : ["shown: \(coordinator.shownCards) (expected [\"B\"])"])
        }
        do {
            let coordinator = StandInCoordinator()
            coordinator.practiceItemArrived("A")
            coordinator.practiceItemArrived("B")
            coordinator.voice.reachNextCue()
            let shownAtTheFirstSentence = coordinator.shownCards
            coordinator.stopSpeakingImmediately()
            checkRecorder.record("two cards: the first at its sentence, the second at the stop, in order", failures:
                shownAtTheFirstSentence == ["A"] && coordinator.shownCards == ["A", "B"] ? [] : ["at the first sentence: \(shownAtTheFirstSentence), after the stop: \(coordinator.shownCards)"])
        }
        do {
            var deliveries = VoiceTimedDeliveries<String>()
            let firstToken = deliveries.add("A")
            let secondToken = deliveries.add("B")
            let takenThroughSecond = deliveries.take(through: secondToken)
            let takenThroughFirstAfterwards = deliveries.take(through: firstToken)
            checkRecorder.record("a later cue takes the earlier cards with it; the earlier cue then takes nothing", failures:
                takenThroughSecond == ["A", "B"] && takenThroughFirstAfterwards.isEmpty && deliveries.isEmpty
                    ? [] : ["through B: \(takenThroughSecond), then through A: \(takenThroughFirstAfterwards), left: \(deliveries.count)"])
        }
        do {
            var deliveries = VoiceTimedDeliveries<String>()
            let staleToken = deliveries.add("A")
            let takenAtTheStop = deliveries.takeAll()
            _ = deliveries.add("C")
            let takenByTheStaleCue = deliveries.take(through: staleToken)
            checkRecorder.record("an old cue that runs after a stop never brings back its card, nor takes a newer one", failures:
                takenAtTheStop == ["A"] && takenByTheStaleCue.isEmpty && deliveries.count == 1
                    ? [] : ["at the stop: \(takenAtTheStop), by the stale cue: \(takenByTheStaleCue), left: \(deliveries.count)"])
        }
    }

    // MARK: Helpers

    /// One case at every chunk size: the spoken text must be exactly `expectedSpokenText`.
    static func checkSpokenText(_ caseName: String, replyText: String, expectedSpokenText: String, _ checkRecorder: inout CheckRecorder) {
        for chunkCharacterCount in chunkCharacterCounts {
            let spoken = spokenText(of: replyText, chunkCharacterCount: chunkCharacterCount)
            let failures = spoken == expectedSpokenText
                ? []
                : ["got:      \(quoted(spoken))\n      expected: \(quoted(expectedSpokenText))"]
            checkRecorder.record("\(caseName), \(describe(chunkCharacterCount))", failures: failures)
        }
    }

    /// What the voice would be given for this reply, streamed in chunks as the coordinator feeds it.
    static func spokenText(of replyText: String, chunkCharacterCount: Int?) -> String {
        var filter = SpokenReplyTextFilter()
        var spoken = ""
        for chunk in chunks(of: replyText, characterCount: chunkCharacterCount) {
            spoken += filter.speakableText(from: chunk)
        }
        return spoken + filter.finish()
    }

    static func chunks(of text: String, characterCount: Int?) -> [String] {
        guard let characterCount else { return [text] }
        var chunks: [String] = []
        var chunkStart = text.startIndex
        while chunkStart < text.endIndex {
            let chunkEnd = text.index(chunkStart, offsetBy: characterCount, limitedBy: text.endIndex) ?? text.endIndex
            chunks.append(String(text[chunkStart..<chunkEnd]))
            chunkStart = chunkEnd
        }
        return chunks
    }

    static func describe(_ chunkCharacterCount: Int?) -> String {
        guard let chunkCharacterCount else { return "whole text" }
        return "\(chunkCharacterCount)-character chunks"
    }

    /// Line breaks made visible, so a failure shows exactly what was spoken.
    static func quoted(_ text: String) -> String {
        "\"" + text.replacingOccurrences(of: "\n", with: "\\n") + "\""
    }
}

struct CheckRecorder {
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

    mutating func record(_ checkName: String, failure: String) {
        record(checkName, failures: [failure])
    }
}
