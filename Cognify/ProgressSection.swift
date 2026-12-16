//
//  ProgressSection.swift
//  Cognify
//
//  Progress, the bottom of Today (plan §7, §8; Phase 6): mastery by strand,
//  minutes per week, and the misconceptions the grading has seen and that
//  aren't fixed yet. Real numbers from today_get's `progress`; before there
//  are any, each card says what will appear and when. Sample data (previews
//  and snapshots) carries the Sample badge.
//
//    PROGRESS
//    [ Mastery by strand          ] [ Minutes per week     ]
//    [ Misconceptions to fix                               ]
//

import SwiftUI

/// What Progress does when the student presses something.
enum ProgressAction: Equatable {
    /// Practise the skill a misconception belongs to.
    case practise(skillID: String)
    case openMap
}

/// The Progress section as a pure view.
struct ProgressSectionContent: View {
    let progress: ProgressSummary?
    /// Before enrolment there's nothing to measure yet.
    var hasStudent = true
    var isSample = false
    /// "Now", for "seen yesterday" (a fixed date in snapshots).
    var now = Date()
    var onAction: (ProgressAction) -> Void = { _ in }

    var body: some View {
        VStack(alignment: .leading, spacing: CognifyDesign.Metrics.cardSpacing) {
            FullWindowSectionTitle("Progress")
            FullWindowCardRow(minimumCardWidth: 280) {
                ProgressMasteryCard(
                    strands: progress?.strands ?? [],
                    comparison: progress?.placementComparison,
                    hasStudent: hasStudent,
                    isSample: isSample,
                    onOpenMap: { onAction(.openMap) }
                )
                ProgressWeeklyMinutesCard(weeks: progress?.weeklyMinutes ?? [], isSample: isSample)
            }
            ProgressMisconceptionsCard(
                misconceptions: progress?.activeMisconceptions ?? [],
                hasStudent: hasStudent,
                isSample: isSample,
                now: now,
                onPractise: { onAction(.practise(skillID: $0)) }
            )
        }
    }
}

// MARK: - Mastery

/// Each strand's share of its skills mastered or known, as Mint bars (mastered
/// is Mint everywhere, as on the Map), and how far the student has come since
/// the placement test.
struct ProgressMasteryCard: View {
    let strands: [StrandProgress]
    var comparison: PlacementComparison?
    var hasStudent = true
    var isSample = false
    var onOpenMap: () -> Void = {}

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Mastery by strand", isSample: isSample)
                if strands.isEmpty {
                    ProgressEmptyText(hasStudent
                        ? "Your mastery shows here after your placement test, strand by strand."
                        : "Once you've picked your route and taken the placement test, your mastery shows here.")
                } else {
                    MasteryStrandBars(strands: strands)
                    if let comparison {
                        Text("Known at your placement test: \(Self.percent(comparison.knownShareAtPlacement)). Now: \(Self.percent(comparison.knownShareNow)).")
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(Palette.secondaryText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
                HStack {
                    if isSample { SampleDataFootnote("Example numbers.") }
                    Spacer(minLength: 0)
                    if !strands.isEmpty {
                        Button(action: onOpenMap) {
                            Label("See the Map", systemImage: "point.3.filled.connected.trianglepath.dotted")
                        }
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                        .help("Every skill and how they connect")
                    }
                }
            }
            .fillsCardHeight()
        }
    }

    static func percent(_ share: Double) -> String {
        min(max(share, 0), 1).formatted(.percent.precision(.fractionLength(0)))
    }
}

/// Mastery per strand: the strand's name and its percentage, a Mint bar
/// under them. The name has the line to itself, so a long strand never truncates.
struct MasteryStrandBars: View {
    let strands: [StrandProgress]

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            ForEach(strands) { strand in
                VStack(alignment: .leading, spacing: 5) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(strand.name)
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 8)
                        Text(ProgressMasteryCard.percent(strand.share))
                            .font(CognifyDesign.Typography.metric(size: 13))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                    }
                    MasteryBar(fraction: strand.share)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(strand.name)
                .accessibilityValue("\(ProgressMasteryCard.percent(strand.share)): \(strand.masteredCount) mastered and \(strand.knownCount) known, of \(strand.skillCount) skills")
                .help("\(strand.masteredCount) mastered and \(strand.knownCount) known, of \(strand.skillCount) skills")
            }
        }
    }
}

/// One mastery bar: a faint track and the mastered share in Mint (nothing drawn at 0%).
private struct MasteryBar: View {
    let fraction: Double

    var body: some View {
        GeometryReader { barGeometry in
            let clampedFraction = min(max(fraction, 0), 1)
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.07))
                if clampedFraction > 0 {
                    Capsule()
                        .fill(LinearGradient(
                            colors: [CognifyDesign.Palette.spectrumMint.opacity(0.75), CognifyDesign.Palette.spectrumMint],
                            startPoint: .leading,
                            endPoint: .trailing
                        ))
                        .frame(width: max(6, barGeometry.size.width * clampedFraction))
                }
            }
        }
        .frame(height: 6)
        .frame(minWidth: 60)
    }
}

// MARK: - Minutes per week

/// The last 8 weeks' minutes: this week's as the number, the trend as a sparkline.
struct ProgressWeeklyMinutesCard: View {
    let weeks: [WeeklyMinutes]
    var isSample = false

    private typealias Palette = CognifyDesign.Palette

    private var hasAnyTime: Bool { weeks.contains { $0.minutes > 0 } }

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Minutes per week", isSample: isSample)
                if hasAnyTime {
                    HeroMetric(Int((weeks.last?.minutes ?? 0).rounded()), unit: "min", caption: changeText)
                    Sparkline(
                        values: weeks.map(\.minutes),
                        accessibilityTitle: "Minutes learning per week, last \(weeks.count) weeks"
                    )
                    .frame(height: 56)
                    if let firstWeek = weeks.first, let weekStart = Self.weekStartText(firstWeek.weekStart) {
                        Text("Since the week of \(weekStart)")
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(Palette.tertiaryText)
                    }
                } else {
                    ProgressEmptyText("Your time is counted from your first session: practice, reviews and tutor sessions all count.")
                }
                Spacer(minLength: 0)
                if isSample { SampleDataFootnote("Example numbers.") }
            }
            .fillsCardHeight()
        }
    }

    /// "This week; +24% on last week" (nothing to compare with in the first week).
    private var changeText: String {
        guard weeks.count >= 2 else { return "this week" }
        let thisWeek = weeks[weeks.count - 1].minutes
        let lastWeek = weeks[weeks.count - 2].minutes
        guard lastWeek > 0 else { return "this week" }
        let change = (thisWeek - lastWeek) / lastWeek
        return "this week, \(change.formatted(.percent.precision(.fractionLength(0)).sign(strategy: .always()))) on last week"
    }

    /// "21 Sep" from "2026-09-21".
    static func weekStartText(_ dayString: String) -> String? {
        guard let weekStart = TodayDates.date(fromCalendarDay: dayString) else { return nil }
        return weekStart.formatted(.dateTime.day().month(.abbreviated))
    }
}

// MARK: - Misconceptions

/// The misconceptions the grading has seen and that aren't fixed yet, each with its skill and a way to practise it.
struct ProgressMisconceptionsCard: View {
    let misconceptions: [ActiveMisconception]
    var hasStudent = true
    var isSample = false
    var now = Date()
    var onPractise: (String) -> Void = { _ in }

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Misconceptions to fix", isSample: isSample)
                if misconceptions.isEmpty {
                    ProgressEmptyText(hasStudent
                        ? "None right now. When an answer shows a known mix-up, it's named here until you've practised it away."
                        : "When an answer shows a known mix-up, it's named here until you've practised it away.")
                } else {
                    VStack(alignment: .leading, spacing: 12) {
                        ForEach(misconceptions) { misconception in
                            row(misconception)
                        }
                    }
                }
                if isSample { SampleDataFootnote("Example mix-ups.") }
            }
        }
    }

    private func row(_ misconception: ActiveMisconception) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            Image(systemName: CognifyMeaning.almost.symbolName)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(CognifyMeaning.almost.color)
                // One column, so every line's words start at the same place.
                .frame(width: 16)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(misconception.text)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Text([misconception.skillName, misconception.isRecurring ? "On \(misconception.evidenceCount) questions" : nil, TodayDates.seenText(misconception.lastSeenAt, now: now)].compactMap { $0 }.joined(separator: " · "))
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.tertiaryText)
            }
            Spacer(minLength: 8)
            Button(action: { onPractise(misconception.skillId) }) {
                Label("Practise", systemImage: "pencil")
            }
            .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
            .help("Practise \(misconception.skillName)")
            .accessibilityLabel("Practise \(misconception.skillName)")
        }
        .accessibilityElement(children: .contain)
    }
}

/// A card's words when it has nothing to show yet.
struct ProgressEmptyText: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(CognifyDesign.Palette.secondaryText)
            .fixedSize(horizontal: false, vertical: true)
    }
}
