//
//  WidgetSnapshotViews.swift
//  Cognify, and the CognifyWidget extension
//
//  What the Today widget draws from a WidgetSnapshot: the small widget (due
//  reviews, the streak, the next session in one column) and the medium one
//  (reviews on the left, the next session and the streak on the right).
//  Plain values in (the snapshot and the moment drawn), so the snapshot
//  cases can draw every state without WidgetKit; the extension wraps it
//  (CognifyWidget/CognifyTodayWidget.swift: the widget's background and
//  the click-through URL).
//
//  Look: "ink and living light" on a widget. Ink surface, the numbers in SF
//  Pro Rounded, the streak's days in the heat map's Mint (an open ring for
//  today until there's study), the session's dot in Violet, the one accent.
//  No glow: glow means Cognify is listening, thinking or speaking, and a
//  widget is none of those. Sample data always carries the Sample badge.
//  The steps before placement read as Today's hero card does
//  (LearningNextStepWords).
//
//  Shared with the extension, which also compiles DesignSystem.swift,
//  DesignCards.swift and DesignGlow.swift for the tokens and the badge.
//

import SwiftUI

/// The widget's two sizes (WidgetKit's systemSmall and systemMedium).
enum CognifyTodayWidgetSize {
    case small
    case medium

    /// The whole widget on macOS, margins included (for pictures of it).
    var pointSize: CGSize {
        switch self {
        case .small: CGSize(width: 170, height: 170)
        case .medium: CGSize(width: 364, height: 170)
        }
    }
}

struct CognifyTodayWidgetView: View {
    /// Nil before Cognify has written one (just installed, or never opened).
    let snapshot: WidgetSnapshot?
    let size: CognifyTodayWidgetSize
    /// The moment drawn (the timeline entry's date).
    let date: Date
    var calendar: Calendar = .current
    /// The medium widget's halves link to their own screens. Off in pictures:
    /// `Link` is AppKit-backed and doesn't draw offscreen.
    var linksHalves = true

    var body: some View {
        Group {
            if let snapshot {
                switch (size, Self.isPlaced(snapshot)) {
                case (.small, true): smallPlaced(snapshot)
                case (.medium, true): mediumPlaced(snapshot)
                case (_, false): message(Self.message(for: snapshot), snapshot: snapshot)
                }
            } else {
                message(Self.messageWithoutSnapshot, snapshot: nil)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// Where a click on the widget (outside the medium widget's two halves) goes.
    static func link(for snapshot: WidgetSnapshot?, at date: Date) -> HabitsLink {
        guard let snapshot, isPlaced(snapshot), snapshot.dueReviewCount(at: date) > 0 else { return .today }
        return .reviews
    }

    // MARK: - Placed: reviews, streak, session

    private static func isPlaced(_ snapshot: WidgetSnapshot) -> Bool {
        snapshot.session.state == .ready || snapshot.session.state == .allCaughtUp
    }

    private func smallPlaced(_ snapshot: WidgetSnapshot) -> some View {
        let dueCount = snapshot.dueReviewCount(at: date)
        return VStack(alignment: .leading, spacing: 0) {
            header("Today", snapshot: snapshot)
            Spacer(minLength: 6)
            if dueCount > 0 {
                metric("\(dueCount)", unit: nil, caption: "\(dueCount == 1 ? "review" : "reviews") due · about \(snapshot.reviewMinutes(at: date)) min")
            } else if snapshot.session.state == .ready {
                if let minutes = planMinutes(snapshot) {
                    metric("\(minutes)", unit: "min", caption: "today's session")
                } else {
                    statusLine(symbol: "sun.max.fill", color: CognifyDesign.Palette.accent, text: "Session ready")
                }
            } else {
                statusLine(symbol: "checkmark.circle.fill", color: CognifyDesign.Palette.correct, text: "All caught up")
            }
            Spacer(minLength: 8)
            streakRow(snapshot)
            Spacer(minLength: 5)
            smallFootnote(snapshot, dueCount: dueCount)
        }
    }

    @ViewBuilder
    private func smallFootnote(_ snapshot: WidgetSnapshot, dueCount: Int) -> some View {
        if snapshot.session.state == .ready, dueCount > 0 {
            sessionDotLine(planMinutes(snapshot).map { "Then a \($0)-min session" } ?? "Then today's session")
        } else if snapshot.session.state == .ready {
            footnote("No reviews due")
        } else if let nextReviewAt = snapshot.nextReviewDue(after: date) {
            footnote("Next review \(Self.relativeText(nextReviewAt, from: date))")
        } else {
            footnote("Nothing due")
        }
    }

    private func mediumPlaced(_ snapshot: WidgetSnapshot) -> some View {
        let dueCount = snapshot.dueReviewCount(at: date)
        return HStack(alignment: .top, spacing: 14) {
            linked(dueCount > 0 ? .reviews : .today) {
                VStack(alignment: .leading, spacing: 0) {
                    // "Reviews", not "Reviews due": the Sample badge shares the line in pictures.
                    header("Reviews", snapshot: snapshot)
                    Spacer(minLength: 6)
                    if dueCount > 0 {
                        metric("\(dueCount)", unit: nil, caption: "due · about \(snapshot.reviewMinutes(at: date)) min")
                        Spacer(minLength: 6)
                        ForEach(Array(snapshot.reviews.dueSkillNames.prefix(2).enumerated()), id: \.offset) { _, skillName in
                            footnote(skillName)
                        }
                    } else {
                        statusLine(symbol: "checkmark.circle.fill", color: CognifyDesign.Palette.correct, text: "None due")
                        Spacer(minLength: 6)
                        if let nextReviewAt = snapshot.nextReviewDue(after: date) {
                            footnote("Next \(Self.relativeText(nextReviewAt, from: date))")
                        }
                    }
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
            Rectangle()
                .fill(CognifyDesign.Palette.hairline)
                .frame(width: 1)
            linked(.today) {
                VStack(alignment: .leading, spacing: 0) {
                    header("Next session", snapshot: nil)
                    Spacer(minLength: 6)
                    sessionSummary(snapshot)
                    Spacer(minLength: 8)
                    streakRow(snapshot)
                    Spacer(minLength: 4)
                    footnote(streakCaption(snapshot))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }

    @ViewBuilder
    private func linked<Content: View>(_ link: HabitsLink, @ViewBuilder content: () -> Content) -> some View {
        if linksHalves {
            Link(destination: link.url, label: content)
        } else {
            content()
        }
    }

    @ViewBuilder
    private func sessionSummary(_ snapshot: WidgetSnapshot) -> some View {
        if snapshot.session.state == .ready {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    sessionDot
                    Text("Today's session")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .lineLimit(1)
                }
                if let minutes = planMinutes(snapshot) {
                    Text("About \(minutes) min")
                        .font(CognifyDesign.Typography.metric(size: 13))
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                }
                if snapshot.isSessionPlanCurrent(at: date, calendar: calendar) {
                    if let firstStepTitle = snapshot.session.firstStepTitle { footnote(firstStepTitle) }
                } else {
                    // Yesterday's plan isn't today's; Cognify makes today's when it opens.
                    footnote("Open Cognify for today's plan", lineLimit: 2)
                }
            }
            .accessibilityElement(children: .combine)
        } else {
            VStack(alignment: .leading, spacing: 3) {
                statusLine(symbol: "checkmark.circle.fill", color: CognifyDesign.Palette.correct, text: "All caught up")
                footnote("Extra session if you like")
            }
        }
    }

    /// The plan's minutes, while the plan is today's.
    private func planMinutes(_ snapshot: WidgetSnapshot) -> Int? {
        snapshot.isSessionPlanCurrent(at: date, calendar: calendar) ? snapshot.session.estimatedMinutes : nil
    }

    private func streakCaption(_ snapshot: WidgetSnapshot) -> String {
        let current = snapshot.streakCount(at: date, calendar: calendar)
        let studiedToday = snapshot.isActiveToday(at: date, calendar: calendar)
        switch current {
        case 0: return "Start a streak today"
        case 1: return studiedToday ? "1 day so far" : "1 day: keep it going"
        default: return studiedToday ? "\(current)-day streak" : "\(current) days: keep it going"
        }
    }

    // MARK: - Not placed yet: one message

    private struct WidgetMessage {
        let title: String
        let detail: String
        var symbolName = "sparkle"
        /// A shorter detail for the small widget, when `detail` wouldn't fit beside a progress bar.
        var smallDetail: String?
        /// The placement test's answers so far, as a share of about how many it asks.
        var progress: Double?
    }

    private static let messageWithoutSnapshot = WidgetMessage(
        title: "Open Cognify",
        detail: "Your reviews, streak and next session show here."
    )

    private static func message(for snapshot: WidgetSnapshot) -> WidgetMessage {
        let session = snapshot.session
        switch session.state {
        case .preparing:
            return WidgetMessage(title: "Your maths map is being built", detail: "Sessions start once it's ready.", symbolName: "hourglass")
        case .pickRoute:
            return WidgetMessage(title: "Pick your route", detail: "Then a placement test finds where to start.", symbolName: "signpost.right")
        case .placementTest:
            return WidgetMessage(title: "Take the placement test", detail: "It finds where your foundations break.", symbolName: "list.bullet.clipboard")
        case .placementInProgress:
            guard let answered = session.placementAnsweredCount, let aboutTotal = session.placementAboutTotal, aboutTotal > 0 else {
                return WidgetMessage(title: "Finish your placement test", detail: "It carries on where you left off.", symbolName: "list.bullet.clipboard")
            }
            return WidgetMessage(
                title: "Finish your placement test",
                detail: "\(answered) of about \(aboutTotal) answered. It carries on where you left off.",
                symbolName: "list.bullet.clipboard",
                smallDetail: "\(answered) of about \(aboutTotal) answered",
                progress: min(1, Double(answered) / Double(aboutTotal))
            )
        case .ready, .allCaughtUp, .unknown:
            return WidgetMessage(title: "Open Cognify", detail: "See today's plan.")
        }
    }

    private func message(_ widgetMessage: WidgetMessage, snapshot: WidgetSnapshot?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            header("Today", snapshot: snapshot)
            Spacer(minLength: 8)
            Image(systemName: widgetMessage.symbolName)
                .font(.system(size: 20, weight: .medium))
                .foregroundStyle(CognifyDesign.Palette.accent)
                .accessibilityHidden(true)
            Spacer(minLength: 6)
            Text(widgetMessage.title)
                .font(.system(size: size == .small ? 15 : 17, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(2)
                .minimumScaleFactor(0.85)
                .fixedSize(horizontal: false, vertical: true)
            Text(size == .small ? widgetMessage.smallDetail ?? widgetMessage.detail : widgetMessage.detail)
                .font(.system(size: 12))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .lineLimit(size == .small ? 3 : 2)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 2)
            if let progress = widgetMessage.progress {
                progressBar(progress)
                    .padding(.top, 8)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    /// The placement test's progress: Violet on a faint track (it's "about" a total, so no numbers on it).
    private func progressBar(_ progress: Double) -> some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.10))
                Capsule()
                    .fill(CognifyDesign.Palette.accent)
                    .frame(width: max(4, geometry.size.width * progress))
            }
        }
        .frame(height: 4)
        .frame(maxWidth: size == .small ? .infinity : 220)
        .accessibilityHidden(true)
    }

    // MARK: - Pieces

    /// The overline, after Cognify's mark (a still spectrum dot: a mark, not a glow), and the Sample badge.
    private func header(_ title: String, snapshot: WidgetSnapshot?) -> some View {
        HStack(spacing: 6) {
            Circle()
                .fill(AngularGradient(colors: CognifyDesign.Palette.spectrum + [CognifyDesign.Palette.spectrumIndigo], center: .center))
                .frame(width: 8, height: 8)
                .accessibilityHidden(true)
            OverlineLabel(title)
                .lineLimit(1)
            Spacer(minLength: 4)
            if snapshot?.isSample == true {
                SampleBadge()
            }
        }
    }

    private func metric(_ value: String, unit: String?, caption: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(value)
                    .font(CognifyDesign.Typography.heroMetric)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                if let unit {
                    Text(unit)
                        .font(CognifyDesign.Typography.metric(size: 15))
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                }
            }
            Text(caption)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .lineLimit(1)
                .minimumScaleFactor(0.85)
        }
        .accessibilityElement(children: .combine)
    }

    private func statusLine(symbol: String, color: Color, text: String) -> some View {
        HStack(spacing: 6) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(color)
                .accessibilityHidden(true)
            Text(text)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
    }

    /// The last seven days as dots (Mint with study; today an open ring until there is).
    private func streakRow(_ snapshot: WidgetSnapshot) -> some View {
        let days = snapshot.lastSevenDays(at: date, calendar: calendar)
        let studiedToday = snapshot.isActiveToday(at: date, calendar: calendar)
        let current = snapshot.streakCount(at: date, calendar: calendar)
        return HStack(spacing: 8) {
            HStack(spacing: 3) {
                ForEach(Array(days.enumerated()), id: \.offset) { index, hadStudy in
                    let isToday = index == days.count - 1
                    Circle()
                        .fill(hadStudy ? CognifyDesign.Palette.spectrumMint : Color.white.opacity(isToday ? 0 : 0.12))
                        .overlay {
                            if isToday && !hadStudy {
                                Circle().strokeBorder(Color.white.opacity(0.36), lineWidth: 1)
                            }
                        }
                        .frame(width: 7, height: 7)
                }
            }
            if size == .small {
                Text(current == 0 ? "Start today" : current == 1 ? "1 day" : "\(current) days")
                    .font(CognifyDesign.Typography.metric(size: 12))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(current == 0
            ? "No streak yet"
            : "\(current)-day streak\(studiedToday ? ", studied today" : ", not studied yet today")")
    }

    private var sessionDot: some View {
        Circle()
            .fill(CognifyDesign.Palette.accent)
            .frame(width: 6, height: 6)
            .accessibilityHidden(true)
    }

    private func sessionDotLine(_ text: String) -> some View {
        HStack(spacing: 5) {
            sessionDot
            footnote(text)
        }
    }

    private func footnote(_ text: String, lineLimit: Int = 1) -> some View {
        Text(text)
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            .lineLimit(lineLimit)
            .fixedSize(horizontal: false, vertical: lineLimit > 1)
    }

    /// "in 3 hours", "tomorrow": from the moment drawn, not from now (the timeline draws ahead).
    private static func relativeText(_ target: Date, from date: Date) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .full
        formatter.dateTimeStyle = .named
        return formatter.localizedString(for: target, relativeTo: date)
    }
}
