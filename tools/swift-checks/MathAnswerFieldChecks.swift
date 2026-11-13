//
//  MathAnswerFieldChecks.swift
//  Cognify swift-checks
//
//  Offline checks for the app's half of the maths answer field's protocol
//  (Cognify/MathAnswerFieldProtocol.swift): the commands it sends the page
//  (protocol.ts reads them), the messages it reads back (the prompt-only
//  page's renderMath answers too), what it sends when the card's values
//  change (a new question, a reload, the same feedback for a later check),
//  and the plain-text maths of the practice card's feedback.
//  Compiled together with that one file into a small program:
//
//      compile_and_run MathAnswerFieldChecks \
//        tools/swift-checks/MathAnswerFieldChecks.swift Cognify/MathAnswerFieldProtocol.swift
//
//  Exit status 0 means every check passed.
//

import Foundation

@main
struct MathAnswerFieldChecks {
    static func main() {
        var recorder = MathAnswerCheckRecorder()
        checkCommandJSON(&recorder)
        checkPageMessages(&recorder)
        checkSync(&recorder)
        checkReadableText(&recorder)
        checkPageStyles(&recorder)
        print("")
        print("\(recorder.passedCount) passed, \(recorder.failedCount) failed")
        exit(recorder.failedCount == 0 ? 0 : 1)
    }

    // MARK: App → page

    static func checkCommandJSON(_ recorder: inout MathAnswerCheckRecorder) {
        let feedback = MathAnswerFeedback(result: .almost, text: "Nearly: check the sign.", checkNumber: 2)
        let expectations: [(MathAnswerPageCommand, String)] = [
            (.setPrompt(markdown: "Solve $x+1=2$"), #"{"kind":"setPrompt","markdown":"Solve $x+1=2$","v":1}"#),
            (.setPrompt(markdown: nil), #"{"kind":"setPrompt","markdown":null,"v":1}"#),
            (.setValue(latex: "\\frac{1}{2}"), #"{"kind":"setValue","latex":"\\frac{1}{2}","v":1}"#),
            (.focus, #"{"kind":"focus","v":1}"#),
            (.clear, #"{"kind":"clear","v":1}"#),
            (.setDisabled(true), #"{"disabled":true,"kind":"setDisabled","v":1}"#),
            (.showFeedback(feedback), #"{"kind":"showFeedback","result":"almost","text":"Nearly: check the sign.","v":1}"#),
            (.showFeedback(nil), #"{"kind":"showFeedback","result":null,"text":"","v":1}"#),
            (.renderMath(MathFormulaRenderRequest(requestID: "formula-3", key: MathFormulaKey(latex: " \\frac{1}{2} ", isDisplay: true, fontSize: 17.5))),
             #"{"fontSize":17.5,"isDisplay":true,"kind":"renderMath","latex":"\\frac{1}{2}","requestId":"formula-3","v":1}"#),
        ]
        var failures: [String] = []
        for (command, expectedJSON) in expectations {
            let json = sortedJSON(command.jsonObject)
            if json != expectedJSON { failures.append("\(command): \(json) ≠ \(expectedJSON)") }
        }
        recorder.record("every command is the JSON protocol.ts reads, with v: 1", failures: failures)
    }

    // MARK: Page → app

    static func checkPageMessages(_ recorder: inout MathAnswerCheckRecorder) {
        // As WKScriptMessage delivers them: NSNumbers and strings.
        let expectations: [([String: Any], MathAnswerPageMessage?)] = [
            (["v": NSNumber(value: 1), "kind": "ready", "protocolVersion": NSNumber(value: 1), "height": NSNumber(value: 94)], .ready(protocolVersion: 1, height: 94)),
            (["v": NSNumber(value: 1), "kind": "valueChanged", "latex": "x+1", "asciiMath": "x+1", "isEmpty": NSNumber(value: false)], .valueChanged(MathAnswerValue(latex: "x+1", asciiMath: "x+1"))),
            (["v": NSNumber(value: 1), "kind": "valueChanged", "latex": "", "isEmpty": NSNumber(value: true)], .valueChanged(MathAnswerValue(latex: "", asciiMath: nil))),
            (["v": NSNumber(value: 1), "kind": "submit", "latex": "\\frac{1}{2}", "asciiMath": "(1)/(2)"], .submit(MathAnswerValue(latex: "\\frac{1}{2}", asciiMath: "(1)/(2)"))),
            (["v": NSNumber(value: 1), "kind": "submit", "latex": "x", "asciiMath": ""], .submit(MathAnswerValue(latex: "x", asciiMath: nil))),
            (["v": NSNumber(value: 1), "kind": "dontKnow"], .dontKnow),
            (["v": NSNumber(value: 1), "kind": "heightChanged", "height": NSNumber(value: 170.5)], .heightChanged(170.5)),
            (["v": NSNumber(value: 1), "kind": "focusChanged", "isFocused": NSNumber(value: true)], .focusChanged(isFocused: true)),
            (["kind": "dontKnow"], .dontKnow),
            ([
                "v": NSNumber(value: 1), "kind": "mathRendered", "requestId": "formula-1",
                "x": NSNumber(value: 6), "y": NSNumber(value: 2), "width": NSNumber(value: 113), "height": NSNumber(value: 99),
                "baseline": NSNumber(value: 57.89), "spokenText": "half",
            ], .mathRendered(MathFormulaRenderResult(requestID: "formula-1", x: 6, y: 2, width: 113, height: 99, baseline: 57.89, spokenText: "half"))),
            (["v": NSNumber(value: 1), "kind": "mathRendered", "requestId": "formula-2", "x": NSNumber(value: 0), "y": NSNumber(value: 0), "width": NSNumber(value: 10), "height": NSNumber(value: 20), "baseline": NSNumber(value: 15)],
             .mathRendered(MathFormulaRenderResult(requestID: "formula-2", x: 0, y: 0, width: 10, height: 20, baseline: 15, spokenText: ""))),
            (["v": NSNumber(value: 1), "kind": "mathFailed", "requestId": "formula-4", "error": "MathLive can't read it: unknown-command (\\foo)"],
             .mathFailed(requestID: "formula-4", error: "MathLive can't read it: unknown-command (\\foo)")),
            // Refused: another version, an unknown kind, a missing field.
            (["v": NSNumber(value: 2), "kind": "dontKnow"], nil),
            (["v": NSNumber(value: 1), "kind": "explode"], nil),
            (["v": NSNumber(value: 1), "kind": "submit"], nil),
            (["v": NSNumber(value: 1), "kind": "heightChanged"], nil),
            (["v": NSNumber(value: 1), "kind": "focusChanged"], nil),
            (["v": NSNumber(value: 1), "kind": "mathRendered", "requestId": "f", "x": NSNumber(value: 0), "y": NSNumber(value: 0), "width": NSNumber(value: 10), "height": NSNumber(value: 20)], nil),
            (["v": NSNumber(value: 1), "kind": "mathRendered", "requestId": "f", "x": NSNumber(value: 0), "y": NSNumber(value: 0), "width": NSNumber(value: 0), "height": NSNumber(value: 20), "baseline": NSNumber(value: 1)], nil),
            (["v": NSNumber(value: 1), "kind": "mathRendered", "x": NSNumber(value: 0), "y": NSNumber(value: 0), "width": NSNumber(value: 10), "height": NSNumber(value: 20), "baseline": NSNumber(value: 1)], nil),
            (["v": NSNumber(value: 1), "kind": "mathFailed"], nil),
        ]
        var failures: [String] = []
        for (body, expected) in expectations {
            let message = MathAnswerPageMessage(body: body)
            if message != expected { failures.append("\(body) → \(String(describing: message)), expected \(String(describing: expected))") }
        }
        if MathAnswerPageMessage(body: "ready") != nil { failures.append("a string body was read as a message") }
        recorder.record("the page's messages are read, and unreadable ones refused", failures: failures)
    }

    // MARK: Sync

    static func checkSync(_ recorder: inout MathAnswerCheckRecorder) {
        let question = MathAnswerFieldConfiguration(questionID: "q1", promptMarkdown: "Solve $3x - 7 = 11$")
        var failures: [String] = []
        func expect(_ name: String, _ commands: [MathAnswerPageCommand], _ expected: [MathAnswerPageCommand]) {
            if commands != expected { failures.append("\(name): \(commands) ≠ \(expected)") }
        }

        expect("a freshly loaded page gets the whole question",
               MathAnswerFieldSync.commands(from: nil, to: question),
               [.setPrompt(markdown: "Solve $3x - 7 = 11$"), .clear, .setDisabled(false)])

        var withDraft = question
        withDraft.draftLatex = "x="
        withDraft.focusesOnNewQuestion = true
        expect("a kept draft is put in, and the field focused when asked",
               MathAnswerFieldSync.commands(from: nil, to: withDraft),
               [.setPrompt(markdown: "Solve $3x - 7 = 11$"), .clear, .setValue(latex: "x="), .setDisabled(false), .focus])

        expect("nothing changed: nothing is sent", MathAnswerFieldSync.commands(from: question, to: question), [])

        var draftEchoed = question
        draftEchoed.draftLatex = "x=6"
        expect("the draft changing as the student types isn't sent back (the page owns the answer)",
               MathAnswerFieldSync.commands(from: question, to: draftEchoed), [])

        var checking = draftEchoed
        checking.isDisabled = true
        expect("checking makes the field read-only", MathAnswerFieldSync.commands(from: draftEchoed, to: checking), [.setDisabled(true)])

        let wrong = MathAnswerFeedback(result: .wrong, text: "Not quite.", checkNumber: 1)
        var graded = draftEchoed
        graded.feedback = wrong
        expect("feedback after the check", MathAnswerFieldSync.commands(from: checking, to: graded), [.setDisabled(false), .showFeedback(wrong)])
        expect("the same feedback isn't sent again (the page took its tint away when the student edited)",
               MathAnswerFieldSync.commands(from: graded, to: graded), [])

        var gradedAgain = graded
        gradedAgain.feedback = MathAnswerFeedback(result: .wrong, text: "Not quite.", checkNumber: 2)
        expect("the same words for a later check are new feedback", MathAnswerFieldSync.commands(from: graded, to: gradedAgain), [.showFeedback(gradedAgain.feedback)])

        var cleared = graded
        cleared.feedback = nil
        expect("feedback taken away", MathAnswerFieldSync.commands(from: graded, to: cleared), [.showFeedback(nil)])

        var nextQuestion = MathAnswerFieldConfiguration(questionID: "q2", promptMarkdown: "Solve $2x = 9$", focusesOnNewQuestion: true)
        expect("a new question: new prompt, emptied field, no old feedback, focus",
               MathAnswerFieldSync.commands(from: graded, to: nextQuestion),
               [.setPrompt(markdown: "Solve $2x = 9$"), .clear, .focus])

        nextQuestion.isDisabled = true
        expect("a read-only new question isn't focused",
               MathAnswerFieldSync.commands(from: graded, to: nextQuestion),
               [.setPrompt(markdown: "Solve $2x = 9$"), .clear, .setDisabled(true)])

        var samePromptNewQuestion = question
        samePromptNewQuestion.questionID = "q1-again"
        samePromptNewQuestion.feedback = wrong
        expect("a new question with the same prompt still empties the field, and shows its own feedback",
               MathAnswerFieldSync.commands(from: graded, to: samePromptNewQuestion),
               [.clear, .showFeedback(wrong)])

        expect("a page that loaded again mid-question gets the student's answer back, not the draft",
               MathAnswerFieldSync.commands(from: nil, to: graded, answerToRestore: "x=7"),
               [.setPrompt(markdown: "Solve $3x - 7 = 11$"), .clear, .setValue(latex: "x=7"), .setDisabled(false), .showFeedback(wrong)])

        recorder.record("the page is sent exactly what changed", failures: failures)
    }

    // MARK: Plain-text maths

    static func checkReadableText(_ recorder: inout MathAnswerCheckRecorder) {
        let expectations: [(String, String)] = [
            ("Right: $3 \\times 6 - 7 = 11$.", "Right: 3 × 6 − 7 = 11."),
            ("$\\frac{x^2-1}{x-1}$", "(x²−1)/(x−1)"),
            ("$\\frac{2x}{3}$ and $\\frac12$", "2x/3 and 1/2"),
            ("$\\frac{\\frac{1}{2}}{4}$", "1/2/4"),
            ("$\\sqrt{2} \\approx 1.41$", "√2 ≈ 1.41"),
            ("$\\sqrt{x+1}$ and $\\sqrt[3]{8}$", "√(x+1) and ³√8"),
            ("$x \\le -3$ or $x \\geq 2$, $x \\ne 0$", "x ≤ −3 or x ≥ 2, x ≠ 0"),
            ("$\\sin^{-1}\\left(\\frac{1}{2}\\right) = 30^{\\circ}$", "sin⁻¹(1/2) = 30°"),
            ("$a_1 + a_{12} = 2^{n+1}$", "a₁ + a₁₂ = 2ⁿ⁺¹"),
            ("$x^{2y}$", "x^(2y)"),
            ("$\\pi r^2$, $\\theta$, $\\infty$, $\\pm 2$", "π r², θ, ∞, ± 2"),
            ("$\\text{cost} = 5$", "cost = 5"),
            ("**Almost**: simplify $\\dfrac{18}{3}$.", "**Almost**: simplify 18/3."),
            ("A pen costs $5 and a book $10.", "A pen costs $5 and a book $10."),
            ("\\$5 off", "$5 off"),
            ("$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$", "x = (−b ± √(b² − 4ac))/2a"),
            ("Display \\[a^2+b^2=c^2\\] and inline \\(x\\)", "Display a²+b²=c² and inline x"),
            ("no maths at all", "no maths at all"),
            ("$\\int_0^1 2x\\,dx$ and $\\sum_{k=1}^{n} k$", "∫₀¹ 2x dx and ∑_(k=1)ⁿ k"),
            ("$x \\in A \\cup B$, $x \\notin \\emptyset$", "x ∈ A ∪ B, x ∉ ∅"),
            ("$\\Rightarrow \\Delta = b^2 - 4ac$, $\\angle ABC = 90^\\circ$", "⇒ Δ = b² − 4ac, ∠ ABC = 90°"),
            ("$\\lim_{x \\to 0} \\frac{\\sin x}{x}$", "lim_(x → 0) (sin x)/x"),
            ("$\\csc\\theta \\cdot \\sec\\theta$", "cosecθ · secθ"),
            // A mixed number keeps its whole part apart: never 11/12.
            ("$1\\tfrac{1}{12}$, $2\\frac{3}{4}$ and $x\\frac{1}{2}$", "1 1/12, 2 3/4 and x1/2"),
        ]
        var failures: [String] = []
        for (input, expected) in expectations {
            let readable = MathAnswerReadableText.readable(fromMarkdownWithMath: input)
            if readable != expected { failures.append("\(input) → \(readable), expected \(expected)") }
        }
        recorder.record("feedback maths reads as plain text", failures: failures)
    }

    // MARK: Page styles

    static func checkPageStyles(_ recorder: inout MathAnswerCheckRecorder) {
        var failures: [String] = []
        let expectations: [(MathAnswerFieldPageStyle, String)] = [(.embeddedInCard, "?embedded=1"), (.standalone, ""), (.promptOnly, "?promptOnly=1")]
        for (style, expectedQuery) in expectations where style.pageQuery != expectedQuery {
            failures.append("\(style) → \(style.pageQuery), expected \(expectedQuery)")
        }
        if MathFormulaKey(latex: "  x^2 \n", isDisplay: false, fontSize: 16) != MathFormulaKey(latex: "x^2", isDisplay: false, fontSize: 16) {
            failures.append("a formula's key ignores the space round its LaTeX")
        }
        recorder.record("each page style asks for its page (the prompt-only one too)", failures: failures)
    }

    // MARK: Helpers

    static func sortedJSON(_ object: [String: Any]) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]) else { return "?" }
        return String(decoding: data, as: UTF8.self)
    }
}

struct MathAnswerCheckRecorder {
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
