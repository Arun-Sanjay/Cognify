//
//  CognifyTodayWidget.swift
//  CognifyWidget
//
//  Today in Cognify: due reviews, the streak and the next session (plan §8
//  item 7), in small and medium sizes. The app writes a snapshot whenever
//  Today's summary changes and asks WidgetKit to reload this widget; the
//  timeline then carries the day on without the app: an entry each time a
//  review comes due (the count goes up), and one at midnight (a new day:
//  today's dot opens again, a missed day ends the streak, yesterday's plan
//  stops showing its minutes). The drawing is CognifyTodayWidgetView
//  (Cognify/WidgetSnapshotViews.swift), shared with the snapshot cases.
//
//  A click opens Cognify through a cognify:// link: the reviews when some
//  are due, otherwise Today (the medium widget's halves link separately).
//

import SwiftUI
import WidgetKit

struct CognifyTodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: CognifyWidgetKind.today, provider: CognifyTodayTimelineProvider()) { entry in
            CognifyTodayWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("Today in Cognify")
        .description("Your due reviews, your streak and your next session.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

nonisolated struct CognifyTodayEntry: TimelineEntry {
    let date: Date
    /// Nil before Cognify has written one.
    let snapshot: WidgetSnapshot?
}

/// WidgetKit calls this off the main actor, hence `nonisolated`; it only reads the snapshot file.
nonisolated struct CognifyTodayTimelineProvider: TimelineProvider {
    /// At most this many entries for reviews coming due (a day rarely has more).
    static let maximumReviewEntries = 12

    func placeholder(in context: Context) -> CognifyTodayEntry {
        CognifyTodayEntry(date: Date(), snapshot: nil)
    }

    /// The gallery's preview and quick looks: the real snapshot when there is one.
    func getSnapshot(in context: Context, completion: @escaping @Sendable (CognifyTodayEntry) -> Void) {
        completion(CognifyTodayEntry(date: Date(), snapshot: WidgetSnapshotStore.appGroup.read()))
    }

    func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<CognifyTodayEntry>) -> Void) {
        let now = Date()
        let calendar = Calendar.current
        let snapshot = WidgetSnapshotStore.appGroup.read()
        let nextMidnight = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: now)) ?? now.addingTimeInterval(86_400)
        let entries = Self.entryDates(for: snapshot, from: now, until: nextMidnight)
            .map { CognifyTodayEntry(date: $0, snapshot: snapshot) }
        // Asked again at midnight: the app may have written a newer snapshot meanwhile.
        completion(Timeline(entries: entries, policy: .after(nextMidnight)))
    }

    /// Now, each time a review comes due before `endDate`, and `endDate` itself.
    static func entryDates(for snapshot: WidgetSnapshot?, from now: Date, until endDate: Date) -> [Date] {
        let reviewDueDates = (snapshot?.reviews.dueDates ?? [])
            .filter { $0 > now && $0 < endDate }
            .prefix(maximumReviewEntries)
        return [now] + reviewDueDates + [endDate]
    }
}

struct CognifyTodayWidgetEntryView: View {
    @Environment(\.widgetFamily) private var widgetFamily
    let entry: CognifyTodayEntry

    var body: some View {
        CognifyTodayWidgetView(
            snapshot: entry.snapshot,
            size: widgetFamily == .systemMedium ? .medium : .small,
            date: entry.date
        )
        .widgetURL(CognifyTodayWidgetView.link(for: entry.snapshot, at: entry.date).url)
        .containerBackground(CognifyDesign.Palette.surface1, for: .widget)
        // Cognify's ink is dark only; the widget stays so in a light desktop.
        .environment(\.colorScheme, .dark)
    }
}
