//
//  HabitsChecks.swift
//  Cognify swift-checks
//
//  Offline checks for Phase 6's habits, on plain values only (no
//  notification centre, no WidgetKit, no Spotlight, no app group):
//  - the widget's snapshot carried forward in time (reviews coming due, the
//    streak over a new day, the week's dots, the exam, yesterday's plan);
//  - its file: written only when something changed, read back the same,
//    a newer or broken file ignored (in a throwaway folder);
//  - the cognify:// links, both ways;
//  - the daily reminder's words in each state, and the week it schedules;
//  - what "Review Due Cards" does and says from a Today hours old (review
//    finding voice-3), and setting the week's reminders once notifications are
//    allowed after the reminder was turned on (voice-4).
//  Compiled together with the two files it checks:
//
//      compile_and_run HabitsChecks \
//        tools/swift-checks/HabitsChecks.swift Cognify/WidgetSnapshot.swift Cognify/ReminderDigest.swift
//
//  Exit status 0 means every check passed.
//

import Foundation

@main
struct HabitsChecks {
    static func main() {
        var recorder = HabitsCheckRecorder()
        checkProjections(&recorder)
        checkStore(&recorder)
        checkLinks(&recorder)
        checkDigests(&recorder)
        checkPlan(&recorder)
        checkReviewsShortcut(&recorder)
        checkNotificationsAllowedLater(&recorder)
        print("")
        print("\(recorder.passedCount) passed, \(recorder.failedCount) failed")
        exit(recorder.failedCount == 0 ? 0 : 1)
    }

    // MARK: Fixtures

    /// India, like the sample student: day boundaries fall where the checks expect.
    static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Kolkata") ?? .current
        return calendar
    }()

    static func time(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
        calendar.date(from: DateComponents(year: 2026, month: 11, day: day, hour: hour, minute: minute)) ?? Date()
    }

    /// Made 13 Nov 9:00: two reviews due, one due at 15:00 today, one tomorrow at 10:00; a 4-day streak, studied today.
    static func snapshot(
        state: WidgetSnapshot.Session.State = .ready,
        dueCount: Int = 2,
        activeToday: Bool = true,
        isSample: Bool = false
    ) -> WidgetSnapshot {
        WidgetSnapshot(
            generatedAt: time(13, 9),
            isSample: isSample,
            session: WidgetSnapshot.Session(
                state: state,
                estimatedMinutes: state == .ready ? 28 : nil,
                firstStepTitle: state == .ready ? "Quick win: Solve a linear equation" : nil,
                placementAnsweredCount: state == .placementInProgress ? 6 : nil,
                placementAboutTotal: state == .placementInProgress ? 30 : nil,
                nextReviewAt: state == .allCaughtUp ? time(14, 10) : nil
            ),
            reviews: WidgetSnapshot.Reviews(
                dueCount: dueCount,
                dueDates: [time(12, 8), time(13, 7), time(13, 15), time(14, 10)],
                dueSkillNames: ["Laws of indices", "Values at 30°, 45° and 60°"]
            ),
            streak: WidgetSnapshot.Streak(
                current: 4,
                longest: 9,
                activeToday: activeToday,
                day: "2026-11-13",
                lastSevenDays: [true, true, false, true, true, true, activeToday]
            ),
            exam: WidgetSnapshot.Exam(date: "2026-12-08", label: "Maths 1 end-sem", daysLeft: 25)
        )
    }

    // MARK: Projections

    static func checkProjections(_ recorder: inout HabitsCheckRecorder) {
        let studied = snapshot()
        var failures: [String] = []
        expect(studied.dueReviewCount(at: time(13, 9)), 2, "due at the snapshot", &failures)
        expect(studied.dueReviewCount(at: time(13, 14, 59)), 2, "due just before 15:00", &failures)
        expect(studied.dueReviewCount(at: time(13, 15)), 3, "due at 15:00", &failures)
        expect(studied.dueReviewCount(at: time(14, 11)), 4, "due next morning", &failures)
        expect(studied.reviewMinutes(at: time(13, 15)), 9, "minutes for 3 reviews", &failures)
        expect(studied.nextReviewDue(after: time(13, 9)), time(13, 15), "next review", &failures)
        expect(studied.nextReviewDue(after: time(14, 11)), nil, "no review after the last", &failures)
        recorder.record("reviews coming due after the snapshot are counted", failures: failures)

        failures = []
        let notYet = snapshot(activeToday: false)
        expect(studied.streakCount(at: time(13, 22), calendar: calendar), 4, "same day, studied", &failures)
        expect(notYet.streakCount(at: time(13, 22), calendar: calendar), 4, "same day, not yet", &failures)
        expect(studied.streakCount(at: time(14, 9), calendar: calendar), 4, "next day, studied the day before", &failures)
        expect(notYet.streakCount(at: time(14, 9), calendar: calendar), 0, "next day, a missed day", &failures)
        expect(studied.streakCount(at: time(15, 9), calendar: calendar), 0, "two days on", &failures)
        expect(studied.isActiveToday(at: time(13, 23, 59), calendar: calendar), true, "studied today, late evening", &failures)
        expect(studied.isActiveToday(at: time(14, 0, 1), calendar: calendar), false, "a new day starts not yet studied", &failures)
        recorder.record("the streak carries through yesterday and ends after a missed day", failures: failures)

        failures = []
        expect(studied.lastSevenDays(at: time(13, 12), calendar: calendar), [true, true, false, true, true, true, true], "the snapshot's week", &failures)
        expect(studied.lastSevenDays(at: time(14, 12), calendar: calendar), [true, false, true, true, true, true, false], "a day on", &failures)
        expect(studied.lastSevenDays(at: time(25, 12), calendar: calendar), Array(repeating: false, count: 7), "twelve days on", &failures)
        expect(studied.examDaysLeft(at: time(14, 12), calendar: calendar), 24, "exam a day on", &failures)
        expect(studied.examDaysLeft(at: calendar.date(byAdding: .day, value: 26, to: time(13, 12)) ?? Date(), calendar: calendar), nil, "exam passed", &failures)
        expect(studied.isSessionPlanCurrent(at: time(13, 23), calendar: calendar), true, "plan the same day", &failures)
        expect(studied.isSessionPlanCurrent(at: time(14, 0, 1), calendar: calendar), false, "yesterday's plan", &failures)
        recorder.record("the week's dots, the exam and the plan move on with the days", failures: failures)
    }

    // MARK: The file

    static func checkStore(_ recorder: inout HabitsCheckRecorder) {
        let folderURL = FileManager.default.temporaryDirectory.appendingPathComponent("cognify-habits-checks-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folderURL) }
        let store = WidgetSnapshotStore(folderURL: folderURL)
        var failures: [String] = []
        expect(store.read(), nil, "nothing before the first write", &failures)
        let original = snapshot()
        expect((try? store.write(original)) ?? false, true, "first write", &failures)
        var later = original
        later.generatedAt = time(13, 9, 30).addingTimeInterval(0.25)
        expect((try? store.write(later)) ?? true, false, "the same content later isn't written again", &failures)
        expect(store.read()?.generatedAt, original.generatedAt, "the older time is kept", &failures)
        var changed = original
        changed.reviews.dueCount = 0
        expect((try? store.write(changed)) ?? false, true, "a change is written", &failures)
        expect(store.read()?.reviews.dueCount, 0, "read back", &failures)
        expect(store.read()?.sameContent(as: changed), true, "read back the same", &failures)
        recorder.record("the snapshot file is written only when it changes", failures: failures)

        failures = []
        if let fileURL = store.fileURL {
            var newer = changed
            newer.version = WidgetSnapshot.currentVersion + 1
            try? WidgetSnapshotStore.encoder.encode(newer).write(to: fileURL)
            expect(store.read(), nil, "a newer Cognify's file is skipped", &failures)
            try? Data("{ not json".utf8).write(to: fileURL)
            expect(store.read(), nil, "a broken file is skipped", &failures)
        }
        expect(WidgetSnapshotStore(folderURL: nil).read(), nil, "no folder", &failures)
        expect((try? WidgetSnapshotStore(folderURL: nil).write(original)) ?? true, false, "no folder, nothing written", &failures)
        recorder.record("a newer, broken or missing file reads as none", failures: failures)
    }

    // MARK: Links

    static func checkLinks(_ recorder: inout HabitsCheckRecorder) {
        var failures: [String] = []
        let links: [HabitsLink] = [.today, .reviews, .map(skillID: nil), .map(skillID: "ALG.NUM.SURDS"), .practice(skillID: "CALC.DIFF.POWER-RULE"), .practice(skillID: nil), .subject(projectID: "a1b2 c3")]
        for link in links {
            expect(HabitsLink(url: link.url), link, "round trip \(link.url.absoluteString)", &failures)
        }
        expect(HabitsLink.reviews.url.absoluteString, "cognify://reviews", "reviews URL", &failures)
        expect(HabitsLink.map(skillID: "ALG.NUM.SURDS").url.absoluteString, "cognify://map?skill=ALG.NUM.SURDS", "map URL", &failures)
        expect(HabitsLink(url: URL(string: "COGNIFY://Today")!), .today, "case doesn't matter", &failures)
        expect(HabitsLink(url: URL(string: "cognify://map?skill=")!), .map(skillID: nil), "an empty skill is none", &failures)
        expect(HabitsLink(url: URL(string: "cognify://subject")!), nil, "a subject needs its id", &failures)
        expect(HabitsLink(url: URL(string: "cognify://settings")!), nil, "unknown place", &failures)
        expect(HabitsLink(url: URL(string: "cognify-canvas://app/today")!), nil, "the canvas's scheme isn't a link", &failures)
        expect(HabitsLink(url: URL(string: "https://today")!), nil, "other schemes", &failures)
        recorder.record("cognify:// links round-trip and refuse anything else", failures: failures)
    }

    // MARK: The reminder

    static func checkDigests(_ recorder: inout HabitsCheckRecorder) {
        let evening = time(13, 18)
        var failures: [String] = []
        expect(ReminderDigest.make(from: snapshot(isSample: true), at: evening, calendar: calendar), nil, "never for sample data", &failures)
        expect(
            ReminderDigest.make(from: snapshot(activeToday: false), at: evening, calendar: calendar),
            ReminderDigest(title: "3 reviews due, about 9 minutes", body: "Today's session is ready too. Keep your 4-day streak going."),
            "reviews due, not studied yet", &failures
        )
        expect(
            ReminderDigest.make(from: snapshot(), at: evening, calendar: calendar),
            ReminderDigest(title: "3 reviews due, about 9 minutes", body: "A few minutes now keeps them fresh."),
            "reviews due, studied today", &failures
        )
        expect(
            ReminderDigest.make(from: snapshot(dueCount: 0, activeToday: false), at: time(13, 12), calendar: calendar)?.title,
            "Today's session is ready",
            "nothing due before 15:00", &failures
        )
        expect(
            ReminderDigest.make(from: snapshot(dueCount: 0, activeToday: false), at: time(13, 12), calendar: calendar)?.body,
            "About 28 minutes. Keep your 4-day streak going.",
            "session line with minutes", &failures
        )
        var oneDue = snapshot(dueCount: 1)
        oneDue.reviews.dueDates = [time(13, 7)]
        expect(ReminderDigest.make(from: oneDue, at: evening, calendar: calendar)?.title, "1 review due, about 3 minutes", "one review", &failures)
        recorder.record("the reminder says what's due, for how long, and keeps the streak going", failures: failures)

        failures = []
        var studiedNothingDue = snapshot(dueCount: 0)
        studiedNothingDue.reviews.dueDates = []
        expect(ReminderDigest.make(from: studiedNothingDue, at: evening, calendar: calendar), nil, "studied today, nothing due: quiet", &failures)
        var caughtUp = snapshot(state: .allCaughtUp, dueCount: 0)
        caughtUp.reviews.dueDates = []
        expect(ReminderDigest.make(from: caughtUp, at: evening, calendar: calendar), nil, "all caught up: quiet", &failures)
        expect(ReminderDigest.make(from: snapshot(state: .preparing), at: evening, calendar: calendar), nil, "graph being written: quiet", &failures)
        expect(ReminderDigest.make(from: snapshot(state: .unknown), at: evening, calendar: calendar), nil, "an unknown state: quiet", &failures)
        expect(
            ReminderDigest.make(from: studiedNothingDue, at: time(14, 18), calendar: calendar),
            ReminderDigest(title: "Today's session is ready", body: "Keep your 4-day streak going."),
            "next day: no stale minutes", &failures
        )
        recorder.record("the reminder stays quiet with nothing to do", failures: failures)

        failures = []
        expect(ReminderDigest.make(from: snapshot(state: .pickRoute), at: evening, calendar: calendar)?.title, "Pick your route", "no route", &failures)
        expect(ReminderDigest.make(from: snapshot(state: .placementTest), at: evening, calendar: calendar)?.title, "Take the placement test", "placement test", &failures)
        expect(
            ReminderDigest.make(from: snapshot(state: .placementInProgress), at: evening, calendar: calendar)?.body,
            "You've answered 6 of about 30 questions. It carries on where you left off.",
            "placement in progress", &failures
        )
        recorder.record("before placement, the reminder says what comes first", failures: failures)
    }

    static func checkPlan(_ recorder: inout HabitsCheckRecorder) {
        var failures: [String] = []
        let notYet = snapshot(activeToday: false)
        let morningPlan = ReminderPlan.reminders(from: notYet, after: time(13, 9), minutesAfterMidnight: 18 * 60, calendar: calendar)
        expect(morningPlan.count, 7, "a week from this evening", &failures)
        expect(morningPlan.first?.fireDate, time(13, 18), "today at 6 pm", &failures)
        expect(morningPlan.last?.fireDate, time(19, 18), "the seventh day", &failures)
        let lateEveningPlan = ReminderPlan.reminders(from: notYet, after: time(13, 19), minutesAfterMidnight: 18 * 60, calendar: calendar)
        expect(lateEveningPlan.first?.fireDate, time(14, 18), "after 6 pm, tomorrow first", &failures)
        expect(lateEveningPlan.count, 6, "today's has passed", &failures)
        expect(ReminderPlan.reminders(from: nil, after: time(13, 9), minutesAfterMidnight: 18 * 60, calendar: calendar).count, 0, "no snapshot, no reminders", &failures)
        var caughtUp = snapshot(state: .allCaughtUp, dueCount: 0)
        caughtUp.reviews.dueDates = [time(16, 8)]
        let caughtUpPlan = ReminderPlan.reminders(from: caughtUp, after: time(13, 9), minutesAfterMidnight: 7 * 60 + 30, calendar: calendar)
        expect(caughtUpPlan.map(\.fireDate), [time(17, 7, 30), time(18, 7, 30), time(19, 7, 30)], "quiet until a review is due at the reminder's time", &failures)
        recorder.record("the week of reminders starts at the next time and skips quiet days", failures: failures)
    }

    // MARK: "Review Due Cards" and notifications allowed later

    static func checkReviewsShortcut(_ recorder: inout HabitsCheckRecorder) {
        var failures: [String] = []
        let english = Locale(identifier: "en_US")
        // The finding: Today fetched at 9:00 with nothing due, the next review at 14:00, asked at 18:00.
        var caughtUpAtNine = snapshot(state: .allCaughtUp, dueCount: 0)
        caughtUpAtNine.reviews.dueDates = [time(13, 14), time(14, 10)]
        caughtUpAtNine.session.nextReviewAt = time(13, 14)
        let askedAtSix = ReviewsShortcutAnswer(snapshot: caughtUpAtNine, at: time(13, 18))
        expect(askedAtSix, .showReviews(dueCount: 1), "the review due since 14:00 opens the reviews", &failures)
        expect(askedAtSix.words(at: time(13, 18), locale: english), "1 review is due. Here it is.", "and says so", &failures)
        // Asked before it's due: named as still ahead.
        let askedAtTen = ReviewsShortcutAnswer(snapshot: caughtUpAtNine, at: time(13, 10))
        expect(askedAtTen, .nothingDue(nextReviewAt: time(13, 14)), "at 10:00 nothing's due yet", &failures)
        expect(askedAtTen.words(at: time(13, 10), locale: english), "Nothing's due right now. Your next review comes in 4 hours.", "the next review ahead", &failures)
        // A stale "next review" that has passed with nothing due is never said as past.
        var nothingLeft = snapshot(state: .allCaughtUp, dueCount: 0)
        nothingLeft.reviews.dueDates = []
        nothingLeft.session.nextReviewAt = time(13, 14)
        let pastNext = ReviewsShortcutAnswer(snapshot: nothingLeft, at: time(13, 18))
        expect(pastNext, .nothingDue(nextReviewAt: nil), "a next review that has passed isn't named", &failures)
        expect(pastNext.words(at: time(13, 18), locale: english).contains("ago"), false, "never \"comes … ago\"", &failures)
        // The ready state (Today names no next review): the one due since still counts.
        var readyAtNine = snapshot(state: .ready, dueCount: 0)
        readyAtNine.reviews.dueDates = [time(13, 14), time(13, 20)]
        expect(ReviewsShortcutAnswer(snapshot: readyAtNine, at: time(13, 18)), .showReviews(dueCount: 1), "ready: the review due at 14:00 isn't skipped", &failures)
        expect(ReviewsShortcutAnswer(snapshot: snapshot(), at: time(13, 9)).words(at: time(13, 9), locale: english), "2 reviews are due. Here's the first.", "two due at the snapshot", &failures)
        recorder.record("\"Review Due Cards\" counts reviews due since Today was fetched and names only a next review ahead", failures: failures)
    }

    static func checkNotificationsAllowedLater(_ recorder: inout HabitsCheckRecorder) {
        var failures: [String] = []
        // The finding: turned on while notifications were off (nothing was set), then allowed in System Settings.
        expect(ReminderAuthorization.needsRemindersSetAgain(from: .denied, to: .allowed, isEnabled: true), true, "denied, then allowed", &failures)
        expect(ReminderAuthorization.needsRemindersSetAgain(from: .notAsked, to: .allowed, isEnabled: true), true, "the prompt answered yes", &failures)
        expect(ReminderAuthorization.needsRemindersSetAgain(from: .notChecked, to: .allowed, isEnabled: true), true, "first look this launch", &failures)
        expect(ReminderAuthorization.needsRemindersSetAgain(from: .allowed, to: .allowed, isEnabled: true), false, "already allowed: nothing new", &failures)
        expect(ReminderAuthorization.needsRemindersSetAgain(from: .denied, to: .allowed, isEnabled: false), false, "the reminder is off", &failures)
        expect(ReminderAuthorization.needsRemindersSetAgain(from: .allowed, to: .denied, isEnabled: true), false, "turned off: nothing to set", &failures)
        expect(ReminderAuthorization.allowed.letsRemindersBeSet, true, "allowed: Settings shows the next reminder", &failures)
        for stillOff in [ReminderAuthorization.notChecked, .notAsked, .denied, .unavailable] {
            expect(stillOff.letsRemindersBeSet, false, "\(stillOff): no \"Next: …\" for a reminder that can't be set", &failures)
        }
        recorder.record("notifications allowed after the reminder was turned on set the week then", failures: failures)
    }

    // MARK: Helpers

    static func expect<Value: Equatable>(_ actual: Value, _ expected: Value, _ what: String, _ failures: inout [String]) {
        if actual != expected { failures.append("\(what): got \(String(describing: actual)), expected \(String(describing: expected))") }
    }
}

struct HabitsCheckRecorder {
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
