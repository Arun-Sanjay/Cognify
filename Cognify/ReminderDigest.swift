//
//  ReminderDigest.swift
//  Cognify
//
//  What the daily reminder says ("3 reviews due, about 9 minutes"), worked
//  out from the widget's snapshot for the moment it fires. Plain values in,
//  plain words out, so the swift-checks can try every state without the
//  notification centre (ReminderScheduler.swift posts it).
//
//  Quiet on purpose (plan §5 rule 20: no pressure early on): nothing is sent
//  on a day with nothing to do, or once today's study is done and no review
//  is due; the streak is mentioned only to keep one going, never to scold.
//

import Foundation

nonisolated struct ReminderDigest: Equatable, Sendable {
    let title: String
    let body: String

    /// The reminder for `fireDate`, or nil when there's nothing worth a notification.
    static func make(from snapshot: WidgetSnapshot, at fireDate: Date, calendar: Calendar) -> ReminderDigest? {
        // Sample data is for pictures of the widget, never for the student's notifications.
        guard !snapshot.isSample else { return nil }
        let session = snapshot.session
        switch session.state {
        case .preparing, .unknown:
            return nil
        case .pickRoute:
            return ReminderDigest(
                title: "Pick your route",
                body: "Tell Cognify where you're coming from, then take the placement test."
            )
        case .placementTest:
            return ReminderDigest(
                title: "Take the placement test",
                body: "It finds where your foundations break, so every session after it fits you."
            )
        case .placementInProgress:
            let progressLine: String
            if let answered = session.placementAnsweredCount, let aboutTotal = session.placementAboutTotal, answered > 0 {
                progressLine = "You've answered \(answered) of about \(aboutTotal) questions. It carries on where you left off."
            } else {
                progressLine = "It carries on where you left off."
            }
            return ReminderDigest(title: "Finish your placement test", body: progressLine)
        case .ready, .allCaughtUp:
            return studyDigest(from: snapshot, at: fireDate, calendar: calendar)
        }
    }

    /// Placed: the reviews due then, today's session, and the streak.
    private static func studyDigest(from snapshot: WidgetSnapshot, at fireDate: Date, calendar: Calendar) -> ReminderDigest? {
        let dueCount = snapshot.dueReviewCount(at: fireDate)
        let studiedToday = snapshot.isActiveToday(at: fireDate, calendar: calendar)
        let streakCount = snapshot.streakCount(at: fireDate, calendar: calendar)
        let streakLine = streakCount >= 2 && !studiedToday ? "Keep your \(streakCount)-day streak going." : nil
        let isSessionReady = snapshot.session.state == .ready

        if dueCount > 0 {
            let title = "\(dueCount) \(dueCount == 1 ? "review" : "reviews") due, about \(snapshot.reviewMinutes(at: fireDate)) minutes"
            let sessionLine = isSessionReady && !studiedToday ? "Today's session is ready too." : nil
            let body = [sessionLine, streakLine].compactMap { $0 }.joined(separator: " ")
            return ReminderDigest(title: title, body: body.isEmpty ? "A few minutes now keeps them fresh." : body)
        }
        guard isSessionReady, !studiedToday else { return nil }
        // The plan is made each day: yesterday's estimate isn't today's.
        let minutesLine = snapshot.isSessionPlanCurrent(at: fireDate, calendar: calendar)
            ? snapshot.session.estimatedMinutes.map { "About \($0) minutes." }
            : nil
        let body = [minutesLine, streakLine].compactMap { $0 }.joined(separator: " ")
        return ReminderDigest(title: "Today's session is ready", body: body.isEmpty ? "Pick up where you left off." : body)
    }
}

/// One reminder to schedule: when it fires and what it says.
nonisolated struct ScheduledReminder: Equatable, Sendable {
    let fireDate: Date
    let digest: ReminderDigest
}

nonisolated enum ReminderPlan {
    /// A week ahead, so reminders keep coming while Cognify is closed; each
    /// change to Today's summary replaces them with fresh words.
    static let daysAhead = 7

    /// The reminders for the coming days at the student's time: today's too
    /// if that time is still ahead, and none for a day with nothing to say.
    static func reminders(
        from snapshot: WidgetSnapshot?,
        after now: Date,
        minutesAfterMidnight: Int,
        calendar: Calendar,
        days: Int = daysAhead
    ) -> [ScheduledReminder] {
        guard let snapshot else { return [] }
        let hour = min(23, max(0, minutesAfterMidnight / 60))
        let minute = min(59, max(0, minutesAfterMidnight % 60))
        let startOfToday = calendar.startOfDay(for: now)
        return (0..<days).compactMap { dayOffset in
            guard let day = calendar.date(byAdding: .day, value: dayOffset, to: startOfToday),
                  let fireDate = calendar.date(bySettingHour: hour, minute: minute, second: 0, of: day),
                  // A time a moment away could pass before the request lands.
                  fireDate > now.addingTimeInterval(30),
                  let digest = ReminderDigest.make(from: snapshot, at: fireDate, calendar: calendar) else { return nil }
            return ScheduledReminder(fireDate: fireDate, digest: digest)
        }
    }
}

// MARK: - "Review Due Cards"

/// What the "Review Due Cards" action (Shortcuts, Siri, the widget's
/// cognify://reviews) does and says, worked out like the reminder: from the
/// snapshot of Today, carried forward to the moment it's asked. Cognify runs
/// all day in the menu bar and Today is only fetched again when something
/// changes, so a review that has come due since counts (as it does in the
/// widget and the reminder), and the next review is named only while it's
/// still ahead (never "comes 4 hours ago").
nonisolated enum ReviewsShortcutAnswer: Equatable, Sendable {
    /// Reviews are due: the review session opens.
    case showReviews(dueCount: Int)
    /// Nothing's due: Today opens; `nextReviewAt` is the next one still ahead, if any.
    case nothingDue(nextReviewAt: Date?)

    init(snapshot: WidgetSnapshot, at date: Date) {
        let dueCount = snapshot.dueReviewCount(at: date)
        self = dueCount > 0 ? .showReviews(dueCount: dueCount) : .nothingDue(nextReviewAt: snapshot.nextReviewDue(after: date))
    }

    /// What Siri or Shortcuts says.
    func words(at date: Date, locale: Locale = .current) -> String {
        switch self {
        case .showReviews(let dueCount):
            return dueCount == 1 ? "1 review is due. Here it is." : "\(dueCount) reviews are due. Here's the first."
        case .nothingDue(let nextReviewAt?) where nextReviewAt > date:
            let formatter = RelativeDateTimeFormatter()
            formatter.dateTimeStyle = .named
            formatter.locale = locale
            return "Nothing's due right now. Your next review comes \(formatter.localizedString(for: nextReviewAt, relativeTo: date))."
        case .nothingDue:
            return "Nothing's due right now."
        }
    }
}

// MARK: - Notifications allowed

/// Whether macOS lets Cognify post notifications (read without asking).
nonisolated enum ReminderAuthorization: Equatable, Sendable {
    /// Not looked yet.
    case notChecked
    /// macOS hasn't asked the student yet.
    case notAsked
    case allowed
    /// Turned off for Cognify in System Settings › Notifications.
    case denied
    /// Not an app bundle (snapshots, checks): notifications can't work here.
    case unavailable

    /// Reminders can actually be set (Settings shows the next one only then).
    var letsRemindersBeSet: Bool { self == .allowed }

    /// Turning the reminder on while notifications were off sets nothing:
    /// there's nothing to set until macOS allows them. When the student then
    /// allows them in System Settings, the week of reminders has to be set
    /// there and then (nothing else would until Today changes).
    static func needsRemindersSetAgain(from previous: ReminderAuthorization, to current: ReminderAuthorization, isEnabled: Bool) -> Bool {
        isEnabled && current == .allowed && previous != .allowed
    }
}
