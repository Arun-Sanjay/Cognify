//
//  WidgetSnapshotPublisher.swift
//  Cognify (the app only)
//
//  Turns Today's summary (and the learner's review due times) into the
//  widget's snapshot (WidgetSnapshot.swift), writes it into the app group's
//  container and asks WidgetKit to reload the widget, only when something
//  the widget shows has changed. HabitsServices calls `publish` whenever
//  LearningController's Today summary changes.
//
//  The container is touched only when this build is entitled to the app
//  group (Cognify.entitlements, from project.yml). Writing to a group
//  container without the entitlement can make macOS ask the student whether
//  Cognify may "access data from other apps"; the snapshot isn't worth that.
//

import Foundation
import Security
import WidgetKit

@MainActor
final class WidgetSnapshotPublisher {
    private let store: WidgetSnapshotStore
    /// The last snapshot written (or found at launch).
    private(set) var publishedSnapshot: WidgetSnapshot?
    private var hasLoggedMissingEntitlement = false

    /// - Parameter store: the app group's file by default; nil in snapshots and checks, which write nothing.
    init(store: WidgetSnapshotStore? = nil) {
        self.store = store ?? (Self.isEntitledToAppGroup ? .appGroup : WidgetSnapshotStore(folderURL: nil))
    }

    /// The snapshot the widget shows now (written by an earlier launch), if any.
    func storedSnapshot() -> WidgetSnapshot? {
        store.read()
    }

    /// Writes the snapshot when it says something new, then reloads the widget.
    func publish(_ snapshot: WidgetSnapshot) {
        guard !snapshot.isSample else { return }
        guard store.folderURL != nil else {
            if !hasLoggedMissingEntitlement {
                hasLoggedMissingEntitlement = true
                CognifyDebugLog.write("🧩 Not entitled to the app group \(CognifyAppGroup.identifier): the widget's snapshot isn't written")
            }
            return
        }
        do {
            if try store.write(snapshot) {
                WidgetCenter.shared.reloadTimelines(ofKind: CognifyWidgetKind.today)
            }
            publishedSnapshot = snapshot
        } catch {
            CognifyDebugLog.write("🧩 Couldn't write the widget's snapshot: \(error.localizedDescription)")
        }
    }

    /// Whether this process is signed with the app group (read from its own signature).
    static let isEntitledToAppGroup: Bool = {
        guard let task = SecTaskCreateFromSelf(nil),
              let value = SecTaskCopyValueForEntitlement(task, "com.apple.security.application-groups" as CFString, nil) else { return false }
        return (value as? [String])?.contains(CognifyAppGroup.identifier) ?? false
    }()
}

// MARK: - From Today's summary

@MainActor
extension WidgetSnapshot {
    /// The snapshot as of the moment the bridge made Today (its `generatedAt`).
    /// Today's due count is as of then, so carrying it forward from then
    /// counts every review that has come due since. Made from a Today hours
    /// old (Cognify runs all day; Today is asked again only when something
    /// changes), a snapshot stamped "now" would miss those reviews in the
    /// widget, the reminder and "Review Due Cards".
    static func asOfToday(_ today: TodaySummary, learner: LearnerState?, calendar: Calendar = .current) -> WidgetSnapshot {
        WidgetSnapshot(
            today: today,
            learner: learner,
            now: WidgetSnapshotDateParsing.date(from: today.generatedAt) ?? Date(),
            calendar: calendar
        )
    }

    /// The widget's view of Today. `learner` adds every review's due time
    /// (Today lists only those due now), so the widget counts later ones too.
    init(today: TodaySummary, learner: LearnerState?, now: Date = Date(), calendar: Calendar = .current, isSample: Bool = false) {
        let hero = today.hero
        let sessionState: Session.State = switch hero.state {
        case .graphNotReady: .preparing
        case .needsRoute: .pickRoute
        case .needsPlacement: .placementTest
        case .placementInProgress: .placementInProgress
        case .ready: .ready
        case .allCaughtUp: .allCaughtUp
        case .unrecognized: .unknown
        }
        let isReady = hero.state == .ready
        let session = Session(
            state: sessionState,
            estimatedMinutes: isReady ? hero.estimatedMinutes.map { max(1, Int($0.rounded())) } : nil,
            firstStepTitle: isReady ? hero.planPreview.first?.title : nil,
            placementAnsweredCount: hero.placementAnsweredCount,
            placementAboutTotal: hero.placementAboutTotal,
            nextReviewAt: hero.nextReviewAt.flatMap(WidgetSnapshotDateParsing.date(from:))
        )

        let reviewDueTimes = learner?.skills.compactMap { $0.dueAt.flatMap(WidgetSnapshotDateParsing.date(from:)) }
            ?? today.dueReviews.skills.compactMap { WidgetSnapshotDateParsing.date(from: $0.dueAt) }
        let reviews = Reviews(
            dueCount: today.dueReviews.count,
            dueDates: reviewDueTimes.sorted(),
            dueSkillNames: today.dueReviews.skills.sorted { $0.dueAt < $1.dueAt }.prefix(3).map(\.name)
        )

        // The heat map's last day is the bridge's "today"; the student's calendar otherwise.
        let streakDay = today.streak.days.last?.date ?? Self.dayString(for: now, calendar: calendar)
        let streak = Streak(
            current: today.streak.current,
            longest: today.streak.longest,
            activeToday: today.streak.activeToday,
            day: streakDay,
            lastSevenDays: today.streak.days.suffix(7).map(\.active)
        )

        self.init(
            generatedAt: now,
            isSample: isSample,
            session: session,
            reviews: reviews,
            streak: streak,
            exam: today.exam.map { Exam(date: $0.date, label: $0.label, daysLeft: $0.daysLeft) }
        )
    }
}

/// The bridge's times are ISO 8601, with or without milliseconds ("2026-11-13T09:00:00.000Z").
enum WidgetSnapshotDateParsing {
    private static let withFractionalSeconds: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static let withoutFractionalSeconds: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    static func date(from text: String) -> Date? {
        withFractionalSeconds.date(from: text) ?? withoutFractionalSeconds.date(from: text)
    }
}

// MARK: - Sample snapshots (snapshot cases, the widget gallery's preview)

@MainActor
extension WidgetSnapshot {
    /// LearningSampleData's Today as the widget sees it, at the sample's own
    /// moment (13 Nov 2026, 9:00): every picture of the widget is marked Sample.
    /// - Parameter hero: Today's card (LearningSampleData.heroReady when nil).
    static func sample(hero: TodayHero? = nil, activeToday: Bool = true) -> WidgetSnapshot {
        var today = LearningSampleData.today(hero: hero ?? LearningSampleData.heroReady)
        today.streak.activeToday = activeToday
        return WidgetSnapshot(
            today: today,
            learner: LearningSampleData.learner,
            now: WidgetSnapshotDateParsing.date(from: LearningSampleData.sampleTime) ?? Date(),
            calendar: sampleCalendar,
            isSample: true
        )
    }

    /// When the sample snapshot was made: the moment its pictures are drawn at.
    static var sampleMoment: Date { WidgetSnapshotDateParsing.date(from: LearningSampleData.sampleTime) ?? Date() }

    /// The sample student's calendar (India), so sample days fall where LearningSampleData put them.
    static var sampleCalendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Kolkata") ?? .current
        return calendar
    }
}
