//
//  WidgetSnapshot.swift
//  Cognify, and the CognifyWidget extension
//
//  What the Today widget and the daily reminder show: due reviews, the
//  streak and the next session, as one small JSON file. The app writes it
//  into the app group's container whenever Today's summary changes
//  (WidgetSnapshotPublisher.swift); the widget extension reads it
//  (CognifyWidget/CognifyTodayWidget.swift); the reminder digest is worked
//  out from the same values (ReminderDigest.swift).
//
//  The widget can't ask the bridge anything, and its timeline runs while
//  Cognify may be closed, so the snapshot carries what's needed to stay
//  right for a day or two on its own: every review's due time (so a review
//  coming due later is counted then) and the day the streak was counted on
//  (so a new day starts with "not yet today", and a missed day ends it).
//
//  Shared with the extension, so: Foundation only, nothing from the app,
//  and `nonisolated` (the extension's timeline provider reads it off the
//  main actor; the swift-checks compile it alone).
//
//  Also here: `HabitsLink`, the cognify:// links the widget, the reminder
//  and the app's own routing share.
//

import Foundation

/// The app group the app and its widget share. On macOS an app group is the
/// team ID and a name (no "group." prefix): that form needs no provisioning
/// profile, and macOS checks it against the team that signed the app.
nonisolated enum CognifyAppGroup {
    static let identifier = "X9QBNJ3K9M.com.arunsanjay.cognify"

    /// The group's folder in ~/Library/Group Containers. On macOS this URL is
    /// returned whether or not the process may use it, so callers check the
    /// entitlement first (WidgetSnapshotPublisher does).
    static var containerURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier)
    }
}

/// The widget's kind (WidgetKit's name for it), shared so the app can reload it.
nonisolated enum CognifyWidgetKind {
    static let today = "CognifyToday"
}

// MARK: - The snapshot

nonisolated struct WidgetSnapshot: Codable, Equatable, Sendable {
    /// Raised when a field changes meaning; a reader skips a newer file
    /// rather than misread it.
    static let currentVersion = 1

    /// The tutor engine's planner gives each review 3 minutes
    /// (`reviewMinutes` in bridge/src/tutor/sessionPlanner.ts), so the
    /// widget and the reminder estimate with the same figure.
    static let minutesPerReview = 3

    var version: Int = currentVersion
    var generatedAt: Date
    /// Made from LearningSampleData (the snapshot cases, the widget gallery):
    /// shown only with a Sample badge, never written for the real widget.
    var isSample: Bool
    var session: Session
    var reviews: Reviews
    var streak: Streak
    var exam: Exam?

    /// Today's "Start today's session" card, in the widget's words.
    struct Session: Codable, Equatable, Sendable {
        enum State: String, Codable, Sendable {
            /// The graph is still being written: nothing to study yet.
            case preparing
            /// No route yet (first run).
            case pickRoute
            /// A route, no placement test yet.
            case placementTest
            case placementInProgress
            /// Today's session is planned.
            case ready
            /// Nothing left today.
            case allCaughtUp
            /// A state this build doesn't know (a newer bridge).
            case unknown
        }

        var state: State
        /// `ready`: the plan's estimate.
        var estimatedMinutes: Int?
        /// `ready`: the plan's first step ("Quick win: Solve a linear equation").
        var firstStepTitle: String?
        var placementAnsweredCount: Int?
        var placementAboutTotal: Int?
        /// `allCaughtUp`: when the next review comes due.
        var nextReviewAt: Date?
    }

    struct Reviews: Codable, Equatable, Sendable {
        /// Due when the snapshot was made (Today's count).
        var dueCount: Int
        /// Every review the app knew of, due before or after the snapshot,
        /// earliest first: the widget counts those that come due later.
        var dueDates: [Date]
        /// The skills due now, most overdue first (a few, for the medium widget).
        var dueSkillNames: [String]
    }

    struct Streak: Codable, Equatable, Sendable {
        var current: Int
        var longest: Int
        var activeToday: Bool
        /// The day these were counted on, YYYY-MM-DD in the student's calendar.
        var day: String
        /// The seven days ending on `day`, oldest first: whether each had study.
        var lastSevenDays: [Bool]
    }

    struct Exam: Codable, Equatable, Sendable {
        /// YYYY-MM-DD.
        var date: String
        var label: String?
        /// On `streak.day`.
        var daysLeft: Int
    }
}

// MARK: - The snapshot at a later moment

nonisolated extension WidgetSnapshot {
    /// Whole days from the snapshot's day to `date`'s day (0 the same day,
    /// 1 the next…; never negative). Nil when the stored day can't be read.
    func daysSinceSnapshot(at date: Date, calendar: Calendar) -> Int? {
        guard let snapshotDay = WidgetSnapshot.date(fromDayString: streak.day, calendar: calendar) else { return nil }
        let days = calendar.dateComponents([.day], from: snapshotDay, to: calendar.startOfDay(for: date)).day ?? 0
        return max(0, days)
    }

    /// Reviews due at `date`: Today's count, plus the reviews that have come due since.
    func dueReviewCount(at date: Date) -> Int {
        let comeDueSince = reviews.dueDates.filter { $0 > generatedAt && $0 <= date }.count
        return reviews.dueCount + comeDueSince
    }

    func reviewMinutes(at date: Date) -> Int {
        dueReviewCount(at: date) * Self.minutesPerReview
    }

    /// The first review that isn't due yet at `date`.
    func nextReviewDue(after date: Date) -> Date? {
        ([reviews.dueDates.first { $0 > date }, session.nextReviewAt].compactMap { $0 }).filter { $0 > date }.min()
    }

    /// The streak on `date`'s day. It counts through yesterday until today's
    /// study, so it survives a day without study only until that day ends.
    func streakCount(at date: Date, calendar: Calendar) -> Int {
        switch daysSinceSnapshot(at: date, calendar: calendar) {
        case 0?, nil: streak.current
        case 1?: streak.activeToday ? streak.current : 0
        default: 0
        }
    }

    func isActiveToday(at date: Date, calendar: Calendar) -> Bool {
        daysSinceSnapshot(at: date, calendar: calendar) == 0 && streak.activeToday
    }

    /// The seven days ending on `date`'s day: days after the snapshot had no study it knows of.
    func lastSevenDays(at date: Date, calendar: Calendar) -> [Bool] {
        let shift = min(7, daysSinceSnapshot(at: date, calendar: calendar) ?? 0)
        let known = streak.lastSevenDays.suffix(7)
        let padded = Array(repeating: false, count: max(0, 7 - known.count)) + known
        return Array(padded.dropFirst(shift)) + Array(repeating: false, count: shift)
    }

    /// Days to the exam on `date`'s day; nil once it has passed (or with no exam).
    func examDaysLeft(at date: Date, calendar: Calendar) -> Int? {
        guard let exam else { return nil }
        let daysLeft = exam.daysLeft - (daysSinceSnapshot(at: date, calendar: calendar) ?? 0)
        return daysLeft >= 0 ? daysLeft : nil
    }

    /// Whether the session's plan (its minutes and first step) is the one for `date`'s day:
    /// the plan is made each day, so a snapshot from yesterday doesn't know today's.
    func isSessionPlanCurrent(at date: Date, calendar: Calendar) -> Bool {
        (daysSinceSnapshot(at: date, calendar: calendar) ?? 0) == 0
    }

    /// YYYY-MM-DD in `calendar`.
    static func dayString(for date: Date, calendar: Calendar) -> String {
        let components = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", components.year ?? 0, components.month ?? 0, components.day ?? 0)
    }

    /// The start of a YYYY-MM-DD day in `calendar`.
    static func date(fromDayString dayString: String, calendar: Calendar) -> Date? {
        let parts = dayString.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }
}

// MARK: - The file

/// Reads and writes the snapshot file. The app writes it, the widget reads
/// it; tests and snapshot cases pass a folder of their own.
nonisolated struct WidgetSnapshotStore: Sendable {
    static let fileName = "widget-snapshot.json"

    /// The folder the file lives in (the app group's container), or nil when there is none.
    let folderURL: URL?

    /// The app group's file (only touch it when entitled: see CognifyAppGroup.containerURL).
    static var appGroup: WidgetSnapshotStore {
        WidgetSnapshotStore(folderURL: CognifyAppGroup.containerURL)
    }

    var fileURL: URL? { folderURL?.appendingPathComponent(Self.fileName) }

    /// The stored snapshot; nil when there's none, it can't be read, or it's from a newer Cognify.
    func read() -> WidgetSnapshot? {
        guard let fileURL, let data = try? Data(contentsOf: fileURL) else { return nil }
        guard let snapshot = try? Self.decoder.decode(WidgetSnapshot.self, from: data),
              snapshot.version <= WidgetSnapshot.currentVersion else { return nil }
        return snapshot
    }

    /// Writes the snapshot unless the stored one says the same (its time
    /// aside). Returns whether the file changed, so the widget is only
    /// reloaded when there's something new to show.
    @discardableResult
    func write(_ snapshot: WidgetSnapshot) throws -> Bool {
        guard let folderURL, let fileURL else { return false }
        if let stored = read(), stored.sameContent(as: snapshot) { return false }
        try FileManager.default.createDirectory(at: folderURL, withIntermediateDirectories: true)
        try Self.encoder.encode(snapshot).write(to: fileURL, options: .atomic)
        return true
    }

    static var encoder: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.sortedKeys, .prettyPrinted]
        return encoder
    }

    static var decoder: JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }
}

nonisolated extension WidgetSnapshot {
    /// Equal apart from when it was made. A review due between the two times
    /// changes Today's count, so equal counts and due dates mean the older
    /// snapshot still projects the same numbers.
    /// Compared as written (the file keeps whole seconds), so a snapshot read
    /// back from the file matches the one it was written from.
    func sameContent(as other: WidgetSnapshot) -> Bool {
        var selfAtCommonTime = self
        selfAtCommonTime.generatedAt = .distantPast
        var otherAtCommonTime = other
        otherAtCommonTime.generatedAt = .distantPast
        let encoder = WidgetSnapshotStore.encoder
        return (try? encoder.encode(selfAtCommonTime)) == (try? encoder.encode(otherAtCommonTime))
    }
}

// MARK: - Links

/// Where a click from outside the window takes the student: the widget, the
/// reminder, Spotlight and Shortcuts all end up here (HabitsServices.open).
/// As URLs: cognify://today, cognify://reviews, cognify://map?skill=ID,
/// cognify://practice?skill=ID, cognify://subject?id=ID.
nonisolated enum HabitsLink: Equatable, Sendable {
    case today
    /// The due reviews, one after another.
    case reviews
    case map(skillID: String?)
    case practice(skillID: String?)
    /// A subject's page (a project, in code).
    case subject(projectID: String)

    static let scheme = "cognify"

    var url: URL {
        var components = URLComponents()
        components.scheme = Self.scheme
        switch self {
        case .today:
            components.host = "today"
        case .reviews:
            components.host = "reviews"
        case .map(let skillID):
            components.host = "map"
            if let skillID { components.queryItems = [URLQueryItem(name: "skill", value: skillID)] }
        case .practice(let skillID):
            components.host = "practice"
            if let skillID { components.queryItems = [URLQueryItem(name: "skill", value: skillID)] }
        case .subject(let projectID):
            components.host = "subject"
            components.queryItems = [URLQueryItem(name: "id", value: projectID)]
        }
        return components.url ?? URL(fileURLWithPath: "/")
    }

    init?(url: URL) {
        guard url.scheme?.lowercased() == Self.scheme,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        func queryValue(_ name: String) -> String? {
            components.queryItems?.first { $0.name == name }?.value.flatMap { $0.isEmpty ? nil : $0 }
        }
        switch components.host?.lowercased() {
        case "today": self = .today
        case "reviews": self = .reviews
        case "map": self = .map(skillID: queryValue("skill"))
        case "practice": self = .practice(skillID: queryValue("skill"))
        case "subject":
            guard let projectID = queryValue("id") else { return nil }
            self = .subject(projectID: projectID)
        default: return nil
        }
    }
}
