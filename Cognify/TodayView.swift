//
//  TodayView.swift
//  Cognify
//
//  Today, the top of the full window's sidebar (plan §7, "Main screens"):
//  the day's session, due reviews, the streak, gaps fixed this week, the
//  exam countdown, and a Progress section (mastery by strand, weekly time,
//  recent misconceptions).
//
//  Everything here is a placeholder until the learner model (Phase 3), the
//  placement test (Phase 4), the tutor (Phase 5) and habits (Phase 6)
//  exist. The honesty rule: every card that shows numbers shows example
//  numbers, so it carries the Sample badge and a footnote saying which
//  phase brings the real ones. The session card is disabled ("Your first
//  session comes after the placement test"); its glow holds still, because
//  a turning glow invites a click it can't take yet.
//
//    FRIDAY 13 NOVEMBER
//    Good evening
//    ╭ glow ─────────────────────────────────────────────╮
//    │ TODAY'S SESSION                            SAMPLE │
//    │ Start today's session                             │
//    │ (Start)  🔒 Your first session comes after …      │
//    ╰───────────────────────────────────────────────────╯
//    [ Due reviews ] [ Gaps fixed (this week) ] [ Exam (countdown) ]
//    [ Streak · 12 weeks                                  ]
//    PROGRESS
//    [ Mastery by strand ] [ Weekly time ]
//    [ Recent misconceptions                              ]
//

import SwiftUI

struct TodayView: View {
    var body: some View {
        FullWindowScreenScroll {
            // Once a minute, so the date and greeting follow the clock when the window stays open.
            TimelineView(.everyMinute) { timelineContext in
                TodayScreenContent(date: timelineContext.date)
            }
        }
    }
}

/// Today's page as a pure view: the date decides the header, the rest is sample data.
struct TodayScreenContent: View {
    let date: Date

    private typealias Palette = CognifyDesign.Palette
    private typealias Sample = TodaySampleData

    var body: some View {
        VStack(alignment: .leading, spacing: FullWindowScreenMetrics.sectionSpacing) {
            FullWindowScreenHeader(
                overline: date.formatted(.dateTime.weekday(.wide).day().month(.wide)),
                title: Self.greeting(at: date),
                subtitle: "A preview of your day. Cards marked Sample show example numbers, and each one says when yours arrive."
            )
            TodaySessionHeroCard()
            FullWindowCardRow(minimumCardWidth: 200) {
                dueReviewsCard
                gapsFixedCard
                examCountdownCard
            }
            streakCard
            FullWindowSectionTitle("Progress")
            FullWindowCardRow(minimumCardWidth: 280) {
                masteryCard
                weeklyTimeCard
            }
            misconceptionsCard
        }
    }

    /// "Good morning" until noon, "Good afternoon" until five, then "Good evening".
    static func greeting(at date: Date) -> String {
        let hour = Calendar.current.component(.hour, from: date)
        if hour < 5 || hour >= 17 { return "Good evening" }
        return hour < 12 ? "Good morning" : "Good afternoon"
    }

    // MARK: Cards

    private var dueReviewsCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                // Short titles: three cards share the row, and a title that wraps
                // would push its number below its neighbours'.
                CardTitleLine(title: "Due reviews", isSample: true)
                HeroMetric(Sample.dueReviewCount, unit: "due", caption: "About \(Sample.dueReviewMinutes) minutes")
                TodaySkillList(
                    lines: Sample.dueReviewSkills.map { TodaySkillList.Line(skill: $0.skill, detail: $0.strand) },
                    markerColor: Palette.info
                )
                Spacer(minLength: 0)
                SampleDataFootnote("Reviews arrive in Phase 6, for skills you've learned.")
            }
            .fillsCardHeight()
        }
    }

    private var gapsFixedCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Gaps fixed", isSample: true)
                HeroMetric(Sample.gapsFixed.count, unit: "of \(Sample.gapsFoundCount)", caption: "this week, from your placement test", valueColor: Palette.correct)
                TodaySkillList(
                    lines: Sample.gapsFixed.map { TodaySkillList.Line(skill: $0.skill, detail: $0.fromClass) },
                    markerSystemImageName: CognifyMeaning.correct.symbolName,
                    markerColor: Palette.correct
                )
                Spacer(minLength: 0)
                SampleDataFootnote("Gaps show after your placement test (Phase 4).")
            }
            .fillsCardHeight()
        }
    }

    private var examCountdownCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Exam", isSample: true)
                HeroMetric(Sample.examDaysLeft, unit: "days", caption: "until \(Sample.examName)")
                Label(Sample.examDateText, systemImage: "calendar")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                Spacer(minLength: 0)
                SampleDataFootnote("You'll set your exam when you choose your track (Phase 4).")
            }
            .fillsCardHeight()
        }
    }

    private var streakCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Streak", isSample: true)
                // Side by side when there's room, the heat map under the number when not.
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .top, spacing: 28) {
                        streakNumbers
                        Spacer(minLength: 0)
                        streakHeatMap
                    }
                    VStack(alignment: .leading, spacing: 14) {
                        streakNumbers
                        streakHeatMap
                    }
                }
                SampleDataFootnote("Your streak starts with your first session; streaks arrive in Phase 6.")
            }
        }
    }

    private var streakNumbers: some View {
        VStack(alignment: .leading, spacing: 10) {
            HeroMetric(Sample.streakDays, unit: "days", caption: "Best so far: \(Sample.bestStreakDays) days")
            Label("\(Sample.practisedDaysInTwelveWeeks) days practised in 12 weeks", systemImage: "flame")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(Palette.tertiaryText)
        }
        .fixedSize()
    }

    private var streakHeatMap: some View {
        VStack(alignment: .trailing, spacing: 8) {
            StreakHeatMap(dailyLevels: Sample.streakDailyLevels, cellSize: 11, cellSpacing: 3)
            StreakHeatMapLegend(cellSize: 9)
        }
        .fixedSize()
    }

    private var masteryCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Mastery by strand", isSample: true)
                MasteryStrandBars(strands: Sample.masteryByStrand)
                Spacer(minLength: 0)
                SampleDataFootnote("Your mastery appears after your placement test (Phase 4).")
            }
            .fillsCardHeight()
        }
    }

    private var weeklyTimeCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Weekly time", isSample: true)
                HeroMetric(Sample.weeklyMinutes.last.map { Int($0) } ?? 0, unit: "min", caption: Sample.weeklyChangeText)
                Sparkline(values: Sample.weeklyMinutes, accessibilityTitle: "Minutes learning per week, last 8 weeks")
                    .frame(height: 56)
                Spacer(minLength: 0)
                SampleDataFootnote("Your time is counted from your first session (Phase 6).")
            }
            .fillsCardHeight()
        }
    }

    private var misconceptionsCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Recent misconceptions", isSample: true)
                VStack(alignment: .leading, spacing: 9) {
                    ForEach(Sample.recentMisconceptions, id: \.text) { misconception in
                        HStack(alignment: .firstTextBaseline, spacing: 9) {
                            Image(systemName: misconception.meaning.symbolName)
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(misconception.meaning.color)
                                // One column, so every line's words start at the same place.
                                .frame(width: 16)
                                .accessibilityLabel(misconception.meaning.accessibilityName)
                            Text(misconception.text)
                                .font(CognifyDesign.Typography.body)
                                .foregroundStyle(Palette.primaryText)
                                .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 8)
                            Text(misconception.skill)
                                .font(CognifyDesign.Typography.meta)
                                .foregroundStyle(Palette.tertiaryText)
                        }
                    }
                }
                SampleDataFootnote("Grading spots these as you practise, from Phase 3.")
            }
        }
    }
}

// MARK: - Session Hero

/// "Start today's session": the card that leads the page, with the component
/// glow. Disabled until there's a placement test to plan sessions from.
struct TodaySessionHeroCard: View {
    /// The moment the glow is drawn at while the session is locked: held
    /// still, so it costs no timeline and doesn't beckon (a fixed time also
    /// keeps snapshots identical to the app).
    static let lockedGlowMoment: TimeInterval = 2

    var body: some View {
        CognifyCard(glowState: .highlight, fixedGlowTime: Self.lockedGlowMoment) {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "Today's session", isSample: true, systemImageName: "sparkles")
                Text("Start today's session")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                HStack(spacing: 16) {
                    Label(TodaySampleData.sessionPlanSummary, systemImage: "point.3.connected.trianglepath.dotted")
                    Label("About \(TodaySampleData.sessionMinutes) min", systemImage: "clock")
                }
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                HStack(spacing: 14) {
                    Button(action: {}) {
                        Label("Start", systemImage: "play.fill")
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                    .disabled(true)
                    .accessibilityHint("Available after the placement test")
                    Label("Your first session comes after the placement test", systemImage: "lock.fill")
                        .font(CognifyDesign.Typography.body.weight(.medium))
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                }
                .padding(.top, 2)
                SampleDataFootnote("An example plan. Sessions arrive in Phase 5, after the placement test (Phase 4).")
            }
        }
    }
}

// MARK: - Pieces

/// A card's short list of skills: a marker, the name, and a detail ("Number",
/// "from class 7") on the right; when any name wouldn't fit beside its
/// detail, every detail goes under its name, so a card's lines always match.
private struct TodaySkillList: View {
    struct Line {
        let skill: String
        let detail: String
    }

    let lines: [Line]
    var markerSystemImageName: String?
    let markerColor: Color

    var body: some View {
        ViewThatFits(in: .horizontal) {
            list(detailsUnderNames: false)
            list(detailsUnderNames: true)
        }
    }

    private func list(detailsUnderNames: Bool) -> some View {
        VStack(alignment: .leading, spacing: detailsUnderNames ? 9 : 7) {
            ForEach(lines, id: \.skill) { line in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    marker
                    if detailsUnderNames {
                        VStack(alignment: .leading, spacing: 1) {
                            skillName(line.skill, fitsWhole: false)
                            detailText(line.detail)
                        }
                    } else {
                        skillName(line.skill, fitsWhole: true)
                        Spacer(minLength: 6)
                        detailText(line.detail)
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    @ViewBuilder
    private var marker: some View {
        if let markerSystemImageName {
            Image(systemName: markerSystemImageName)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(markerColor)
                .accessibilityHidden(true)
        } else {
            Circle()
                .fill(markerColor)
                .frame(width: 6, height: 6)
                .alignmentGuide(.firstTextBaseline) { dimensions in dimensions[.bottom] }
                .accessibilityHidden(true)
        }
    }

    /// `fitsWhole`: never truncated, so the one-line layout only "fits" when every name does.
    private func skillName(_ skill: String, fitsWhole: Bool) -> some View {
        Text(skill)
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(CognifyDesign.Palette.primaryText)
            .lineLimit(1)
            .truncationMode(.tail)
            .fixedSize(horizontal: fitsWhole, vertical: false)
    }

    private func detailText(_ detail: String) -> some View {
        Text(detail)
            .font(CognifyDesign.Typography.meta)
            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            .lineLimit(1)
            .fixedSize()
    }
}

/// Mastery per strand as bars: the strand, a Mint bar (mastered is Mint
/// everywhere, as on the Map), the percentage.
struct MasteryStrandBars: View {
    let strands: [TodaySampleData.StrandMastery]

    var body: some View {
        Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 10) {
            ForEach(strands, id: \.strand) { strandMastery in
                GridRow {
                    Text(strandMastery.strand)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .lineLimit(1)
                        .fixedSize()
                    MasteryBar(fraction: strandMastery.masteredFraction)
                    Text(strandMastery.masteredFraction.formatted(.percent.precision(.fractionLength(0))))
                        .font(CognifyDesign.Typography.metric(size: 13))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .gridColumnAlignment(.trailing)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

/// One mastery bar: a faint track and the mastered share in Mint.
private struct MasteryBar: View {
    let fraction: Double

    var body: some View {
        GeometryReader { barGeometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.07))
                Capsule()
                    .fill(LinearGradient(
                        colors: [CognifyDesign.Palette.spectrumMint.opacity(0.75), CognifyDesign.Palette.spectrumMint],
                        startPoint: .leading,
                        endPoint: .trailing
                    ))
                    .frame(width: max(6, barGeometry.size.width * min(max(fraction, 0), 1)))
            }
        }
        .frame(height: 6)
        .frame(minWidth: 60)
    }
}

// MARK: - Sample Data

/// Made-up numbers for the Today placeholders. Every card that shows them
/// carries a Sample badge and says when the real data arrives.
enum TodaySampleData {
    struct DueSkill {
        let skill: String
        let strand: String
    }

    struct FixedGap {
        let skill: String
        /// Where the gap came from, the way the Map labels it ("from class 7").
        let fromClass: String
    }

    struct StrandMastery {
        let strand: String
        let masteredFraction: Double
    }

    struct Misconception {
        let meaning: CognifyMeaning
        let text: String
        let skill: String
    }

    static let sessionPlanSummary = "Fractions → ratios"
    static let sessionMinutes = 20

    static let dueReviewCount = 12
    static let dueReviewMinutes = 9
    static let dueReviewSkills = [
        DueSkill(skill: "Equivalent fractions", strand: "Number"),
        DueSkill(skill: "Unitary method", strand: "Ratio"),
        DueSkill(skill: "Solving 2x + 3 = 11", strand: "Algebra"),
    ]

    static let gapsFoundCount = 5
    static let gapsFixed = [
        FixedGap(skill: "Negative numbers", fromClass: "from class 7"),
        FixedGap(skill: "Order of operations", fromClass: "from class 6"),
        FixedGap(skill: "Area of a triangle", fromClass: "from class 7"),
    ]

    static let examDaysLeft = 41
    static let examName = "Engineering Mathematics II"
    static let examDateText = "Thursday 24 December"

    static let streakDays = 12
    static let bestStreakDays = 19
    /// 84 days, oldest first: patchy at first, steadier lately, the last 12 days unbroken.
    static let streakDailyLevels: [Int] = (0..<84).map { dayNumber in
        if dayNumber >= 72 { return 1 + (dayNumber * 7 + 3) % 4 }
        let pseudoRandom = (dayNumber * 37 + 11) % 10
        if dayNumber < 30 { return pseudoRandom < 5 ? 0 : 1 + pseudoRandom % 2 }
        return pseudoRandom < 3 ? 0 : 1 + pseudoRandom % 4
    }
    static var practisedDaysInTwelveWeeks: Int { streakDailyLevels.filter { $0 > 0 }.count }

    static let masteryByStrand = [
        StrandMastery(strand: "Number", masteredFraction: 0.82),
        StrandMastery(strand: "Algebra", masteredFraction: 0.56),
        StrandMastery(strand: "Geometry", masteredFraction: 0.41),
        StrandMastery(strand: "Statistics", masteredFraction: 0.33),
        StrandMastery(strand: "Calculus", masteredFraction: 0.18),
    ]

    /// Minutes per week, the last 8 weeks, oldest first.
    static let weeklyMinutes: [Double] = [62, 80, 75, 96, 88, 110, 104, 128]
    static var weeklyChangeText: String {
        guard weeklyMinutes.count >= 2 else { return "" }
        let thisWeek = weeklyMinutes[weeklyMinutes.count - 1]
        let lastWeek = weeklyMinutes[weeklyMinutes.count - 2]
        let change = (thisWeek - lastWeek) / max(lastWeek, 1)
        return "\(change.formatted(.percent.precision(.fractionLength(0)).sign(strategy: .always()))) on last week"
    }

    static let recentMisconceptions = [
        Misconception(meaning: .wrong, text: "Adds the denominators when adding fractions", skill: "Fractions"),
        Misconception(meaning: .almost, text: "Reads −3² as (−3)²", skill: "Powers"),
        Misconception(meaning: .almost, text: "Flips the inequality only sometimes when dividing by a negative", skill: "Inequalities"),
    ]
}
