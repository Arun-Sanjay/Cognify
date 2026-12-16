//
//  LearningProtocolChecks.swift
//  Cognify swift-checks
//
//  Offline checks that the app's mirrors of the learning protocol
//  (Cognify/LearningProtocol.swift) read what the bridge writes: every
//  sample in bridge/test/fixtures/learning/protocol-samples.json (written
//  from the bridge's own types, every optional field filled in) is decoded
//  and encoded back, and must come out the same, so a field named
//  differently on the two sides fails here. Also: unknown enum values and
//  fields are tolerated, an older bridge's replies still read, answers and
//  learner_set_language's fields encode as the bridge reads them, and the
//  tutor's chat lines. Compiled together with that one file:
//
//      compile_and_run LearningProtocolChecks \
//        tools/swift-checks/LearningProtocolChecks.swift Cognify/LearningProtocol.swift
//
//  Exit status 0 means every check passed.
//

import Foundation

@main
struct LearningProtocolChecks {
    static func main() {
        var recorder = LearningCheckRecorder()
        guard let samples = loadSamples(&recorder) else {
            print("\n\(recorder.passedCount) passed, \(recorder.failedCount) failed")
            exit(1)
        }
        checkReplies(samples, &recorder)
        checkEvents(samples, &recorder)
        checkTolerance(&recorder)
        checkAnswers(&recorder)
        checkLanguageCommandFields(&recorder)
        print("")
        print("\(recorder.passedCount) passed, \(recorder.failedCount) failed")
        exit(recorder.failedCount == 0 ? 0 : 1)
    }

    static let samplesURL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .appendingPathComponent("../../bridge/test/fixtures/learning/protocol-samples.json")
        .standardizedFileURL

    static func loadSamples(_ recorder: inout LearningCheckRecorder) -> [String: Any]? {
        do {
            let data = try Data(contentsOf: samplesURL)
            let samples = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            recorder.record("protocol-samples.json loads", failures: samples == nil ? ["not a JSON object"] : [])
            return samples
        } catch {
            recorder.record("protocol-samples.json loads", failures: ["\(samplesURL.path): \(error)"])
            return nil
        }
    }

    // MARK: Replies

    static func checkReplies(_ samples: [String: Any], _ recorder: inout LearningCheckRecorder) {
        let replies = samples["replies"] as? [String: Any] ?? [:]
        let tutorReplies = samples["tutorReplies"] as? [String: Any] ?? [:]
        let checks: [(String, Any?, (Data) throws -> Data)] = [
            ("graph_get", replies["graph_get"], roundTrip(GraphGetReply.self)),
            ("learner_get", replies["learner_get"], roundTrip(LearnerState.self)),
            ("routes_list", replies["routes_list"], roundTrip(LearningRoutes.self)),
            ("learner_enrol", replies["learner_enrol"], roundTrip(LearnerEnrolReply.self)),
            ("placement_start", replies["placement_start"], roundTrip(PlacementStateReply.self)),
            ("placement_answer", replies["placement_answer"], roundTrip(PlacementAnswerReply.self)),
            ("placement_result", replies["placement_result"], roundTrip(PlacementResultReply.self)),
            ("practice_next", replies["practice_next"], roundTrip(PracticeNextReply.self)),
            ("practice_submit", replies["practice_submit"], roundTrip(AttemptSubmitReply.self)),
            ("practice_hint", replies["practice_hint"], roundTrip(AttemptHintReply.self)),
            ("review_next", replies["review_next"], roundTrip(ReviewNextReply.self)),
            ("review_submit", replies["review_submit"], roundTrip(ReviewSubmitReply.self)),
            ("today_get", replies["today_get"], roundTrip(TodayGetReply.self)),
            ("skill_forecast_get", replies["skill_forecast_get"], roundTrip(SkillForecastGetReply.self)),
            ("set_exam_date", replies["set_exam_date"], roundTrip(SetExamDateReply.self)),
            ("learner_export", replies["learner_export"], roundTrip(LearnerExportReply.self)),
            ("learner_erase", replies["learner_erase"], roundTrip(LearnerEraseReply.self)),
            ("learner_set_language", replies["learner_set_language"], roundTrip(LearnerSetLanguageReply.self)),
            ("submit_answer", tutorReplies["submit_answer"], roundTrip(TutorActionReply.self)),
            ("end_tutor_session", tutorReplies["end_tutor_session"], roundTrip(EndTutorSessionReply.self)),
            ("tutor_get", tutorReplies["tutor_get"], roundTrip(TutorGetReply.self)),
        ]
        for (name, sample, roundTripping) in checks {
            recorder.record("\(name) reply decodes and encodes back the same", failures: roundTripFailures(sample, roundTripping))
        }
    }

    static func roundTrip<Value: Codable>(_ type: Value.Type) -> (Data) throws -> Data {
        { data in try JSONEncoder().encode(try JSONDecoder().decode(Value.self, from: data)) }
    }

    static func roundTripFailures(_ sample: Any?, _ roundTripping: (Data) throws -> Data) -> [String] {
        guard let sample else { return ["no sample"] }
        do {
            let input = try JSONSerialization.data(withJSONObject: sample)
            let output = try JSONSerialization.jsonObject(with: try roundTripping(input))
            return differences(expected: withoutNulls(sample), actual: output, path: "")
        } catch {
            return ["\(error)"]
        }
    }

    /// Swift leaves nil optionals out; the bridge writes null. Neither is a difference.
    static func withoutNulls(_ value: Any) -> Any {
        if let object = value as? [String: Any] {
            return object.filter { !($0.value is NSNull) }.mapValues(withoutNulls)
        }
        if let array = value as? [Any] { return array.map(withoutNulls) }
        return value
    }

    static func differences(expected: Any, actual: Any, path: String) -> [String] {
        if let expectedObject = expected as? [String: Any] {
            guard let actualObject = actual as? [String: Any] else { return ["\(path): expected an object"] }
            var found: [String] = []
            for key in Set(expectedObject.keys).union(actualObject.keys).sorted() {
                switch (expectedObject[key], actualObject[key]) {
                case (nil, _): found.append("\(path).\(key): the app writes a field the bridge doesn't have")
                case (_, nil): found.append("\(path).\(key): the bridge sends it, the app drops it")
                case (let expectedValue?, let actualValue?): found += differences(expected: expectedValue, actual: actualValue, path: "\(path).\(key)")
                }
            }
            return found
        }
        if let expectedArray = expected as? [Any] {
            guard let actualArray = actual as? [Any], actualArray.count == expectedArray.count else { return ["\(path): arrays differ in length"] }
            return zip(expectedArray, actualArray).enumerated().flatMap { index, pair in differences(expected: pair.0, actual: pair.1, path: "\(path)[\(index)]") }
        }
        return (expected as? NSObject)?.isEqual(actual) == true ? [] : ["\(path): \(expected) became \(actual)"]
    }

    // MARK: Events

    static func checkEvents(_ samples: [String: Any], _ recorder: inout LearningCheckRecorder) {
        let events = samples["events"] as? [[String: Any]] ?? []
        var namesSeen: Set<String> = []
        for event in events {
            guard let name = event["event"] as? String else { continue }
            namesSeen.insert(name)
            var failures: [String] = []
            do {
                let data = try JSONSerialization.data(withJSONObject: event)
                guard let decoded = try LearningBridgeEvent.decode(eventName: name, from: data) else {
                    recorder.record("\(name) event decodes", failures: ["not recognised as a learning event"])
                    continue
                }
                switch decoded {
                case .learnerUpdated(let reason, let changedSkillIDs):
                    if reason == .unrecognized || changedSkillIDs.isEmpty { failures.append("reason \(reason), \(changedSkillIDs)") }
                case .graphUpdated(let status):
                    failures += roundTripFailures(event["graph"], { _ in try JSONEncoder().encode(status) })
                case .practiceItem(let sessionID, let turnID, let card):
                    if sessionID != "chat-1" || turnID != "turn-1" { failures.append("ids \(sessionID) \(turnID ?? "nil")") }
                    failures += roundTripFailures(event["card"], { _ in try JSONEncoder().encode(card) })
                case .answerGraded(_, _, let feedback):
                    failures += roundTripFailures(event["feedback"], { _ in try JSONEncoder().encode(feedback) })
                case .tutorState(_, let tutor):
                    failures += roundTripFailures(event["tutor"], { _ in try JSONEncoder().encode(tutor) })
                case .tutorSessionFinished(_, let summary, let englishStageSuggestion):
                    failures += roundTripFailures(event["summary"], { _ in try JSONEncoder().encode(summary) })
                    if englishStageSuggestion != event["englishStageSuggestion"] as? Int { failures.append("englishStageSuggestion became \(String(describing: englishStageSuggestion))") }
                }
            } catch {
                failures.append("\(error)")
            }
            recorder.record("\(name) event decodes", failures: failures)
        }
        let missing = LearningBridgeEvent.eventNames.subtracting(namesSeen)
        recorder.record("every learning event has a sample", failures: missing.isEmpty ? [] : ["no sample for \(missing.sorted())"])
        let notLearning = (try? LearningBridgeEvent.decode(eventName: "text_delta", from: Data("{}".utf8))) ?? nil
        recorder.record("other events aren't learning events", failures: notLearning == nil ? [] : ["text_delta decoded"])
    }

    // MARK: Tolerance

    static func checkTolerance(_ recorder: inout LearningCheckRecorder) {
        var failures: [String] = []
        let futureStatus = #"{"status":"rebuilding","contentHash":null,"counts":null,"somethingNew":{"a":1}}"#
        do {
            let status = try JSONDecoder().decode(LearningGraphStatus.self, from: Data(futureStatus.utf8))
            if status.status != .unrecognized { failures.append("unknown status became \(status.status)") }
            if status.message != nil || status.loadedAt != nil { failures.append("missing optionals weren't nil") }
        } catch {
            failures.append("a future graph status failed to decode: \(error)")
        }
        let futureSkill = #"{"skillId":"A","probability":0.5,"status":"forgotten","knowledge":"known","isDue":false,"directAttempts":0,"unaidedAttempts":0,"activeMisconceptionIds":[],"inScope":true,"colour":"amber"}"#
        do {
            let skill = try JSONDecoder().decode(LearnerSkillState.self, from: Data(futureSkill.utf8))
            if skill.status != .unrecognized { failures.append("unknown skill status became \(skill.status)") }
            if skill.status == .unknown { failures.append("unrecognized must not read as the real 'unknown' status") }
        } catch {
            failures.append("a future skill state failed to decode: \(error)")
        }
        if (try? JSONDecoder().decode(LearningErrorCode.self, from: Data(#""rate-limited""#.utf8))) != .unrecognized {
            failures.append("an unknown error code didn't decode as unrecognized")
        }
        recorder.record("unknown enum values and fields are tolerated", failures: failures)

        // A bridge built before set-up answers and languages: the reply still reads.
        var olderBridgeFailures: [String] = []
        let olderStudent = #"{"studentId":"stu-1","track":"lateral","routeId":null,"routeName":null,"createdAt":"2026-11-02T10:00:00.000Z","exam":null}"#
        do {
            let student = try JSONDecoder().decode(LearningStudent.self, from: Data(olderStudent.utf8))
            if student.profileAnswers != [:] { olderBridgeFailures.append("missing profileAnswers became \(student.profileAnswers)") }
        } catch {
            olderBridgeFailures.append("a student without profileAnswers failed to decode: \(error)")
        }
        let olderLearner = #"{"graph":{"status":"ready"},"student":null,"skills":[],"statusCounts":{},"goalSkillIds":[],"readySkillIds":[],"nextSkillIds":[],"latestPlacement":null}"#
        do {
            let learner = try JSONDecoder().decode(LearnerState.self, from: Data(olderLearner.utf8))
            if learner.languageProfile != nil || learner.speech != nil { olderBridgeFailures.append("missing language fields weren't nil") }
        } catch {
            olderBridgeFailures.append("a learner state without languages failed to decode: \(error)")
        }
        let summaryJSON = #"{"chatSessionId":"c","tutorSessionId":"s","endedEarly":false,"minutes":10,"segments":[],"masteredSkillIds":[],"deferredSkillIds":[],"resumeSkillId":null}"#
        for (suggestionField, expected) in [("", nil), (#","englishStageSuggestion":null"#, nil), (#","englishStageSuggestion":7"#, nil), (#","englishStageSuggestion":2"#, 2)] as [(String, Int?)] {
            let line = #"{"type":"event","event":"tutor_session_finished","sessionId":"c","summary":"# + summaryJSON + suggestionField + "}"
            do {
                guard case .tutorSessionFinished(_, _, let suggestion)? = try LearningBridgeEvent.decode(eventName: "tutor_session_finished", from: Data(line.utf8)) else {
                    olderBridgeFailures.append("\(suggestionField): not a finished session")
                    continue
                }
                if suggestion != expected { olderBridgeFailures.append("\(suggestionField.isEmpty ? "no suggestion" : suggestionField) gave \(String(describing: suggestion))") }
            } catch {
                olderBridgeFailures.append("\(suggestionField): \(error)")
            }
        }
        if (try? JSONDecoder().decode(LearnerUpdateReason.self, from: Data(#""language""#.utf8))) != .language {
            olderBridgeFailures.append("learner_updated's language reason didn't decode")
        }
        recorder.record("older replies and the new language fields decode", failures: olderBridgeFailures)

        // A bridge built before the hint rule's moreHintsAfterTry and the saved "Not now".
        var olderAttemptFailures: [String] = []
        let olderAttempt = #"{"attemptId":"a","mode":"practice","item":{"itemId":"I","skillId":"S","kind":"numeric","difficulty":1,"promptMarkdown":"$1 + 1$","choices":null,"answerFormat":{"kind":"number","hint":"A number."},"gradedByCode":true,"hintLevels":[1,4]},"skill":{"skillId":"S","name":"Add","gradeLabel":"Class 8"},"detail":null,"triesUsed":0,"maximumTries":2,"hintsGiven":[],"nextHintLevel":1,"finished":false,"review":null,"startedAt":"2026-11-13T09:00:00.000Z"}"#
        do {
            let attempt = try JSONDecoder().decode(LearningAttempt.self, from: Data(olderAttempt.utf8))
            if attempt.moreHintsAfterTry { olderAttemptFailures.append("a missing moreHintsAfterTry became true") }
            if attempt.nextHintLevel != 1 || attempt.maximumTries != 2 { olderAttemptFailures.append("fields beside it changed: \(attempt)") }
        } catch {
            olderAttemptFailures.append("an attempt without moreHintsAfterTry failed to decode: \(error)")
        }
        let waitingAttempt = olderAttempt.replacingOccurrences(of: #""nextHintLevel":1"#, with: #""nextHintLevel":null,"moreHintsAfterTry":true"#)
        if (try? JSONDecoder().decode(LearningAttempt.self, from: Data(waitingAttempt.utf8)))?.moreHintsAfterTry != true {
            olderAttemptFailures.append("moreHintsAfterTry true didn't decode")
        }
        let olderProfile = #"{"explanationLanguage":"kannada","englishStage":1,"moveTowardEnglish":true,"changedAt":"2026-11-13T09:00:00.000Z"}"#
        do {
            let profile = try JSONDecoder().decode(LearnerLanguageProfile.self, from: Data(olderProfile.utf8))
            if profile.stageOfferDeclinedAt != nil { olderAttemptFailures.append("a missing stageOfferDeclinedAt wasn't nil") }
        } catch {
            olderAttemptFailures.append("a profile without stageOfferDeclinedAt failed to decode: \(error)")
        }
        recorder.record("an attempt and a language profile from before the hint rule and Not now decode", failures: olderAttemptFailures)
    }

    // MARK: Answers and tutor lines

    static func checkAnswers(_ recorder: inout LearningCheckRecorder) {
        var failures: [String] = []
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let expectations: [(LearnerAnswer, String)] = [
            (.latex("\\frac{1}{2}"), #"{"kind":"latex","latex":"\\frac{1}{2}"}"#),
            (.choice(choiceID: "choice-1"), #"{"choiceId":"choice-1","kind":"choice"}"#),
            (.dontKnow, #"{"kind":"dont-know"}"#),
        ]
        for (answer, expected) in expectations {
            let encoded = (try? encoder.encode(answer)).flatMap { String(data: $0, encoding: .utf8) } ?? "?"
            if encoded != expected { failures.append("\(answer) encoded as \(encoded), not \(expected)") }
            if (try? JSONDecoder().decode(LearnerAnswer.self, from: Data(expected.utf8))) != answer { failures.append("\(expected) didn't decode back") }
        }
        recorder.record("answers encode as the bridge reads them", failures: failures)

        var lineFailures: [String] = []
        let lines: [(TutorTurnAction, String, String)] = [
            (.submitAnswer(itemID: "i", answer: .latex("x = 3"), timeTakenMilliseconds: 1200), "submit_answer", "My answer: $x = 3$"),
            (.dontKnow(itemID: "i"), "tutor_dont_know", "I don't know."),
            (.help(.hint), "tutor_help", "Can I have a hint?"),
            (.help(.example), "tutor_help", "Can you show me an example?"),
            (.continueSession, "tutor_continue", "Got it, carry on."),
            (.startSession, "tutor_continue", "Let's start."),
        ]
        for (action, commandType, displayText) in lines {
            if action.commandType != commandType { lineFailures.append("\(action) sends \(action.commandType)") }
            if action.displayText != displayText { lineFailures.append("\(action) shows \(action.displayText)") }
        }
        recorder.record("tutor actions name their command and their chat line", failures: lineFailures)
    }
}

extension LearningProtocolChecks {
    // MARK: learner_set_language's fields

    /// Only what the student changed goes: a "Not now" or the switch must not resend (and so reset) the language.
    static func checkLanguageCommandFields(_ recorder: inout LearningCheckRecorder) {
        var failures: [String] = []
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        func text(_ fields: [String: Any]) -> String {
            guard let data = try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]) else { return "?" }
            return String(data: data, encoding: .utf8) ?? "?"
        }
        let expectations: [([String: Any], String)] = [
            (LearnerLanguageCommandFields.fields(explanationLanguage: .kannada), #"{"explanationLanguage":"kannada","type":"learner_set_language"}"#),
            (LearnerLanguageCommandFields.fields(explanationLanguage: .hindiEnglish, englishStage: 2), #"{"englishStage":2,"explanationLanguage":"hindi-english","type":"learner_set_language"}"#),
            (LearnerLanguageCommandFields.fields(moveTowardEnglish: false), #"{"moveTowardEnglish":false,"type":"learner_set_language"}"#),
            (LearnerLanguageCommandFields.fields(declinesStageSuggestion: true), #"{"declineStageSuggestion":true,"type":"learner_set_language"}"#),
            (LearnerLanguageCommandFields.fields(moveTowardEnglish: true, declinesStageSuggestion: true), #"{"declineStageSuggestion":true,"moveTowardEnglish":true,"type":"learner_set_language"}"#),
        ]
        for (fields, expected) in expectations where text(fields) != expected {
            failures.append("sent \(text(fields)), not \(expected)")
        }
        recorder.record("learner_set_language sends only what changed (Not now and the switch keep the language)", failures: failures)
    }
}

struct LearningCheckRecorder {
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
