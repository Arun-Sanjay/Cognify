//
//  TodayView.swift
//  Cognify
//
//  Today, the top of the full window's sidebar (plan §7 "Main screens", §8;
//  Phase 6), from the bridge's today_get (docs/learning-protocol.md,
//  decision 10):
//
//    FRIDAY 13 NOVEMBER
//    Good evening
//    ╭ glow ─────────────────────────────────────────────╮
//    │ TODAY'S SESSION                                    │
//    │ Start today's session                (Start)       │
//    │ about 28 min · warm-up, review, new: surds, …      │
//    ╰────────────────────────────────────────────────────╯
//    [ Due reviews ] [ Gaps fixed this week ] [ Exam ]
//    [ Streak · 12 weeks                                ]
//    PROGRESS (ProgressSection.swift)
//
//  The hero card is the next step (LearnNextStep.swift): pick your route,
//  take or finish the placement test, start (or carry on with) today's
//  session, or all caught up. It glows, turning, while it has something to
//  press; held still while it waits (the maths map is still being built).
//  Once placed, it also leads back to the placement result ("where your
//  foundations break"). Today's plan is planned at the length the student
//  uses on Learn, and Start runs that plan. A gap fixed this week opens the
//  Map on its skill.
//
//  The honesty rule: numbers here are the student's own. Before there are
//  any, each card says what will show and when; the Sample badge is only for
//  sample data (previews and snapshots, `LearningController.sample`).
//

import SwiftUI

struct TodayView: View {
    /// The student's learning state (`learning.today` and the next step).
    let learning: LearningController

    @AppStorage(LearnUnfinishedSession.defaultsKey) private var unfinishedSessionStorage = ""

    var body: some View {
        // Read here, in the view's own body, so a change to the learning state redraws the page.
        let state = TodayScreenState(
            learning: learning,
            unfinishedSession: learning.isShowingSampleData ? nil : LearnUnfinishedSession.resumable(from: unfinishedSessionStorage, now: Date())
        )
        FullWindowScreenScroll {
            // Once a minute, so the date and greeting follow the clock when the window stays open.
            TimelineView(.everyMinute) { timelineContext in
                TodayScreenContent(date: timelineContext.date, state: state, onAction: perform)
            }
        }
        .remembersUnfinishedTutorSession(learning)
    }

    private func perform(_ action: TodayAction) {
        switch action {
        case .takeNextStep(let step):
            learning.dismissError()
            // Today's session as planned and shown here: no subject, at the
            // length Today's plan was planned at (Learn's), in the saved language.
            learning.takeNextStep(step)
        case .reviewNow:
            learning.present(.reviewSession)
        case .seePlacementResult:
            learning.present(.placementResult(placementID: nil))
        case .practise(let skillID):
            learning.requestWindowScreen(.practice(skillID: skillID))
        case .openMap(let skillID):
            learning.requestWindowScreen(.map(skillID: skillID))
        case .setExam(let date, let label):
            Task { await learning.setExamDate(date, label: label) }
        case .dismissError:
            learning.dismissError()
        }
    }
}

/// What the student pressed on Today.
enum TodayAction: Equatable {
    case takeNextStep(TodayHeroState)
    /// The due reviews, one after another (LearningFlowHost's review session).
    case reviewNow
    /// "Where your foundations break", the latest placement's result.
    case seePlacementResult
    case practise(skillID: String?)
    /// The Map, on this skill when there is one.
    case openMap(skillID: String?)
    /// nil clears the date.
    case setExam(date: Date?, label: String?)
    case dismissError
}

/// What Today shows, as plain values.
struct TodayScreenState {
    var today: TodaySummary?
    var nextStep: TodayHeroState?
    var availability: LearningDataAvailability = .available
    var hasStudent = false
    /// A placement test has finished, so there's a result to look at again.
    var hasPlacementResult = false
    var unfinishedSession: LearnUnfinishedSession?
    /// False once the bridge said tutor sessions aren't built yet.
    var tutorSessionsAvailable = true
    var isStartingSession = false
    /// The hero's step (route, placement) is on its way.
    var isTakingStep = false
    var isSavingExam = false
    var heroErrorMessage: String?
    var examErrorMessage: String?
    var graphMessage: String?
    var placementProgress: (answered: Int, aboutTotal: Int)?
    var isSample = false

    /// Ready, with LearningSampleData's day: what the window's snapshots draw.
    static var sample: TodayScreenState {
        TodayScreenState(
            today: LearningSampleData.today(),
            nextStep: .ready,
            hasStudent: true,
            hasPlacementResult: true,
            isSample: true
        )
    }
}

extension TodayScreenState {
    init(learning: LearningController, unfinishedSession: LearnUnfinishedSession?) {
        let nextStep = learning.nextStep
        self.init(
            today: learning.today,
            nextStep: nextStep,
            // Today's summary first; without it, the student's state still gives the next step.
            availability: learning.today != nil ? .available
                : (learning.learner == nil ? learning.availability(of: .learner) : learning.availability(of: .today)),
            hasStudent: learning.hasStudent,
            hasPlacementResult: learning.hasStudent && learning.learner?.latestPlacement?.status == .finished,
            unfinishedSession: unfinishedSession,
            tutorSessionsAvailable: learning.isBuilt(.tutor),
            isStartingSession: learning.isStartingTutorSession,
            isTakingStep: nextStep.flatMap(LearningNextStepWords.activity).map(learning.isLoading) ?? false,
            isSavingExam: learning.isLoading(.examDate),
            heroErrorMessage: learning.errorMessage(for: [.tutor, .placement, .enrolment]),
            examErrorMessage: learning.errorMessage(for: [.examDate]),
            graphMessage: learning.graphStatus?.message,
            placementProgress: learning.placementProgress,
            isSample: learning.isShowingSampleData
        )
    }
}

/// Today's page as a pure view: the date decides the header, the state the rest.
struct TodayScreenContent: View {
    let date: Date
    var state = TodayScreenState.sample
    var onAction: (TodayAction) -> Void = { _ in }
    /// Snapshots: hold the hero's glow at this moment.
    var fixedGlowTime: TimeInterval?

    var body: some View {
        VStack(alignment: .leading, spacing: FullWindowScreenMetrics.sectionSpacing) {
            FullWindowScreenHeader(
                overline: date.formatted(.dateTime.weekday(.wide).day().month(.wide)),
                title: Self.greeting(at: date),
                subtitle: subtitle
            )
            TodayHeroCard(state: state, now: date, fixedGlowTime: fixedGlowTime, onAction: onAction)
            FullWindowCardRow(minimumCardWidth: 200) {
                TodayDueReviewsCard(
                    dueReviews: state.today?.dueReviews,
                    nextReviewAt: state.today?.hero.nextReviewAt,
                    hasStudent: state.hasStudent,
                    isSample: state.isSample,
                    now: date,
                    onReviewNow: { onAction(.reviewNow) }
                )
                TodayGapsFixedCard(
                    gapsFixed: state.today?.gapsFixedThisWeek,
                    hasStudent: state.hasStudent,
                    isSample: state.isSample,
                    onOpenSkill: { skillID in onAction(.openMap(skillID: skillID)) }
                )
                TodayExamCard(
                    exam: state.today?.exam,
                    canSetExam: state.hasStudent,
                    isSaving: state.isSavingExam,
                    errorMessage: state.examErrorMessage,
                    isSample: state.isSample,
                    now: date,
                    onSave: { examDate, label in onAction(.setExam(date: examDate, label: label)) },
                    onDismissError: { onAction(.dismissError) }
                )
            }
            TodayStreakCard(streak: state.today?.streak, isSample: state.isSample)
            ProgressSectionContent(
                progress: state.today?.progress,
                hasStudent: state.hasStudent,
                isSample: state.isSample,
                now: date,
                onAction: { progressAction in
                    switch progressAction {
                    case .practise(let skillID): onAction(.practise(skillID: skillID))
                    case .openMap: onAction(.openMap(skillID: nil))
                    }
                }
            )
        }
    }

    private var subtitle: String? {
        if state.isSample { return "A preview with example numbers: each card marked Sample shows what yours will look like." }
        if !state.hasStudent, state.availability == .available { return "Everything here fills in as you learn. First, the step below." }
        return nil
    }

    /// "Good morning" until noon, "Good afternoon" until five, then "Good evening".
    static func greeting(at date: Date) -> String {
        let hour = Calendar.current.component(.hour, from: date)
        if hour < 5 || hour >= 17 { return "Good evening" }
        return hour < 12 ? "Good morning" : "Good afternoon"
    }
}

// MARK: - Hero

/// The card that leads the page: the next step, with the component glow.
struct TodayHeroCard: View {
    let state: TodayScreenState
    let now: Date
    var fixedGlowTime: TimeInterval?
    let onAction: (TodayAction) -> Void

    /// The moment the glow is drawn at while there's nothing to press: held
    /// still, so it costs no timeline and doesn't beckon.
    static let lockedGlowMoment: TimeInterval = 2

    private typealias Palette = CognifyDesign.Palette

    private var step: TodayHeroState? {
        state.availability == .waitingForBridge && state.today == nil ? nil : state.nextStep
    }

    private var resumes: Bool { step == .ready && state.unfinishedSession != nil }

    private var hasAction: Bool {
        guard let step else { return false }
        return LearningNextStepWords.actionTitle(step) != nil
    }

    var body: some View {
        // Turning while there's something to press; still otherwise (sample data never turns).
        let glowTime = hasAction && !state.isSample ? fixedGlowTime : (fixedGlowTime ?? Self.lockedGlowMoment)
        CognifyCard(glowState: .highlight, fixedGlowTime: glowTime) {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: overline, isSample: state.isSample, systemImageName: "sparkles")
                if let step {
                    stepContent(step)
                } else {
                    waitingContent
                }
                if state.isSample { SampleDataFootnote("An example plan. Yours is planned from your placement test and what's due.") }
            }
        }
    }

    private var overline: String {
        switch step {
        case .ready?, .allCaughtUp?: "Today's session"
        case .needsRoute?, .needsPlacement?, .placementInProgress?: "Your next step"
        default: "Today"
        }
    }

    @ViewBuilder
    private func stepContent(_ step: TodayHeroState) -> some View {
        Text(LearningNextStepWords.title(step, resumesSession: resumes))
            .font(.system(size: 22, weight: .semibold))
            .foregroundStyle(Palette.primaryText)
            .fixedSize(horizontal: false, vertical: true)
        switch step {
        case .ready:
            readyDetails
        case .allCaughtUp:
            caughtUpDetails
        case .placementInProgress:
            detailText(step)
            if let placementProgress = state.placementProgress {
                ProgressView(value: Double(placementProgress.answered), total: Double(max(placementProgress.aboutTotal, 1)))
                    .progressViewStyle(TodayThinBarProgressStyle())
                    .frame(maxWidth: 320)
                    .accessibilityLabel("Placement test progress")
                    .accessibilityValue("\(placementProgress.answered) of about \(placementProgress.aboutTotal) questions")
            }
        default:
            detailText(step)
        }
        actionRow(step)
        if (step == .ready || step == .allCaughtUp) && state.hasPlacementResult {
            placementResultLink
        }
    }

    /// The placement test's result, to look at again: quieter than the step itself.
    private var placementResultLink: some View {
        Button(action: { onAction(.seePlacementResult) }) {
            HStack(spacing: 4) {
                Text("See where your foundations break")
                Image(systemName: "chevron.right")
                    .font(.system(size: 9, weight: .bold))
                    .accessibilityHidden(true)
            }
        }
        .buttonStyle(TodayQuietLinkButtonStyle())
        .help("Your placement test's result, with the gaps it found")
        .accessibilityLabel("Your placement result")
        .accessibilityHint("Shows where your foundations break, from your placement test")
    }

    @ViewBuilder
    private func detailText(_ step: TodayHeroState) -> some View {
        if let detail = LearningNextStepWords.detail(step, graphMessage: state.graphMessage, placementProgress: state.placementProgress) {
            Text(detail)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 600, alignment: .leading)
        }
    }

    @ViewBuilder
    private var readyDetails: some View {
        let hero = state.today?.hero
        if let unfinishedSession = state.unfinishedSession {
            Text("You stopped at \(unfinishedSession.progressLine). It picks up from there.")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
        } else if let hero, !hero.planPreview.isEmpty {
            HStack(spacing: 16) {
                if let estimatedMinutes = hero.estimatedMinutes {
                    Label("About \(Int(estimatedMinutes.rounded())) min", systemImage: "clock")
                }
                Label(hero.planPreview.count == 1 ? "1 part" : "\(hero.planPreview.count) parts", systemImage: "point.3.connected.trianglepath.dotted")
            }
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(Palette.secondaryText)
            LearnPlanPreviewList(items: hero.planPreview)
        } else {
            Text("Planned when you start, from what's due and what you're ready for.")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
        }
    }

    @ViewBuilder
    private var caughtUpDetails: some View {
        let nextReviewText = TodayDates.nextReviewText(state.today?.hero.nextReviewAt, now: now)
        Text(["You've done today's session and nothing is due.", nextReviewText].compactMap { $0 }.joined(separator: " "))
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(Palette.secondaryText)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private func actionRow(_ step: TodayHeroState) -> some View {
        if let actionTitle = LearningNextStepWords.actionTitle(step, resumesSession: resumes) {
            let isBusy = step == .ready || step == .allCaughtUp ? state.isStartingSession : state.isTakingStep
            let needsTutor = step == .ready || step == .allCaughtUp
            HStack(spacing: 12) {
                if step == .allCaughtUp {
                    Button(action: { onAction(.practise(skillID: nil)) }) {
                        Label("Practise Anyway", systemImage: "pencil.and.list.clipboard")
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                }
                Button(action: { onAction(.takeNextStep(step)) }) {
                    if isBusy {
                        HStack(spacing: 7) {
                            ThinkingDots(color: step == .allCaughtUp ? Palette.secondaryText : Palette.textOnAccent)
                            Text(needsTutor ? "Planning…" : "Opening…")
                        }
                    } else {
                        Label(actionTitle, systemImage: LearningNextStepWords.actionSymbol(step))
                    }
                }
                .modifier(TodayHeroButtonStyle(isSecondary: step == .allCaughtUp))
                .disabled(isBusy || (needsTutor && !state.tutorSessionsAvailable))
                .accessibilityHint(accessibilityHint(for: step))
                if needsTutor && !state.tutorSessionsAvailable {
                    Label("Tutor sessions aren't switched on in this version yet.", systemImage: "hourglass")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                } else if let heroErrorMessage = state.heroErrorMessage {
                    LearnErrorLine(message: heroErrorMessage) { onAction(.dismissError) }
                }
            }
            .padding(.top, 2)
        }
    }

    private func accessibilityHint(for step: TodayHeroState) -> String {
        switch step {
        case .ready: resumes ? "Picks up today's session on Learn" : "Plans today's session and opens it on Learn"
        case .allCaughtUp: "Plans another session"
        case .needsRoute: "Choose where you're coming from and heading"
        case .needsPlacement: "Starts the placement test"
        case .placementInProgress: "Carries on with the placement test"
        case .graphNotReady, .unrecognized: ""
        }
    }

    private var waitingContent: some View {
        HStack(spacing: 10) {
            if state.availability != .notBuiltYet {
                ThinkingDots(color: Palette.secondaryText)
            }
            Text(state.availability == .notBuiltYet ? "Today's plan isn't switched on in this version yet." : "Getting your day ready…")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A quiet text button (secondary grey, brighter on hover) for a way back to
/// something already seen, so it never competes with the card's real step.
struct TodayQuietLinkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        TodayQuietLink(configuration: configuration)
    }

    private struct TodayQuietLink: View {
        let configuration: ButtonStyleConfiguration
        @State private var isHovered = false

        var body: some View {
            configuration.label
                .font(CognifyDesign.Typography.meta.weight(.semibold))
                .foregroundStyle(isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
                .opacity(configuration.isPressed ? 0.75 : 1)
                .contentShape(Rectangle())
                .onHover { isHovered = $0 }
                .pointingHandCursorOnHover()
        }
    }
}

/// The hero's main button: Violet, or graphite when it's the second choice.
private struct TodayHeroButtonStyle: ViewModifier {
    let isSecondary: Bool

    func body(content: Content) -> some View {
        if isSecondary {
            content.buttonStyle(CognifySecondaryCapsuleButtonStyle())
        } else {
            content.buttonStyle(CognifyProminentCapsuleButtonStyle(isLarge: true))
        }
    }
}

/// A thin Violet bar on a faint track (the placement test's progress).
private struct TodayThinBarProgressStyle: ProgressViewStyle {
    func makeBody(configuration: Configuration) -> some View {
        GeometryReader { barGeometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.08))
                Capsule()
                    .fill(CognifyDesign.Palette.accent)
                    .frame(width: max(4, barGeometry.size.width * CGFloat(configuration.fractionCompleted ?? 0)))
            }
        }
        .frame(height: 5)
    }
}

// MARK: - Due Reviews

/// Skills learned earlier that are due again (FSRS), and the way into them.
struct TodayDueReviewsCard: View {
    let dueReviews: DueReviews?
    var nextReviewAt: String?
    var hasStudent = true
    var isSample = false
    var now = Date()
    var onReviewNow: () -> Void = {}

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                // Short titles: three cards share the row, and a title that wraps
                // would push its number below its neighbours'.
                CardTitleLine(title: "Due reviews", isSample: isSample)
                if let dueReviews, dueReviews.count > 0 {
                    HeroMetric(dueReviews.count, unit: "due", caption: oldestDueText(dueReviews))
                    TodaySkillList(
                        lines: dueReviews.skills.prefix(3).map { TodaySkillList.Line(id: $0.skillId, skill: $0.name, detail: $0.gradeLabel) },
                        markerColor: Palette.info
                    )
                    if dueReviews.count > 3 {
                        Text("and \(dueReviews.count - 3) more")
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(Palette.tertiaryText)
                    }
                    Spacer(minLength: 0)
                    Button(action: onReviewNow) {
                        Label("Review Now", systemImage: "arrow.triangle.2.circlepath")
                    }
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    .help("The due reviews, one after another")
                } else {
                    HeroMetric(0, unit: "due", caption: dueReviews == nil ? nil : TodayDates.nextReviewText(nextReviewAt, now: now))
                    ProgressEmptyText(hasStudent
                        ? "Skills you've learned come back here when they're due, to keep them fresh."
                        : "Once you've learned some skills, they come back here when they're due.")
                    Spacer(minLength: 0)
                }
                if isSample { SampleDataFootnote("Example reviews.") }
            }
            .fillsCardHeight()
        }
    }

    private func oldestDueText(_ dueReviews: DueReviews) -> String? {
        guard let oldest = dueReviews.skills.compactMap({ ChatTimestampFormatter.date(fromISO8601: $0.dueAt) }).min() else { return nil }
        return "Oldest due \(TodayDates.relativeDay(oldest, now: now))"
    }
}

// MARK: - Gaps Fixed

/// Gaps from earlier classes closed this week, each with where it came from ("from class 8").
struct TodayGapsFixedCard: View {
    let gapsFixed: GapsFixed?
    var hasStudent = true
    var isSample = false
    /// A gap's row opens the Map on its skill (nil: rows are plain text).
    var onOpenSkill: ((String) -> Void)?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Gaps fixed", isSample: isSample)
                let count = gapsFixed?.count ?? 0
                HeroMetric(count, unit: "this week", valueColor: count > 0 ? Palette.correct : Palette.primaryText)
                if let gapsFixed, !gapsFixed.skills.isEmpty {
                    TodaySkillList(
                        lines: gapsFixed.skills.prefix(4).map { TodaySkillList.Line(id: $0.skillId, skill: $0.name, detail: TodayDates.fromGradeText($0.fromGradeLabel)) },
                        markerSystemImageName: CognifyMeaning.correct.symbolName,
                        markerColor: Palette.correct,
                        onOpenSkill: onOpenSkill,
                        openSkillHint: "Shows it on your map"
                    )
                    if gapsFixed.skills.count > 4 {
                        Text("and \(gapsFixed.skills.count - 4) more")
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(Palette.tertiaryText)
                    }
                } else {
                    ProgressEmptyText(hasStudent
                        ? "Gaps from earlier classes that you close show here, with the class each came from."
                        : "After your placement test, the gaps you close show here, with the class each came from.")
                }
                Spacer(minLength: 0)
                if isSample { SampleDataFootnote("Example gaps.") }
            }
            .fillsCardHeight()
        }
    }
}

// MARK: - Exam

/// The exam countdown, and setting the date right here.
struct TodayExamCard: View {
    let exam: ExamCountdown?
    /// The date is the student's: none before enrolment.
    var canSetExam = true
    var isSaving = false
    var errorMessage: String?
    var isSample = false
    var now = Date()
    var onSave: (Date?, String?) -> Void = { _, _ in }
    var onDismissError: () -> Void = {}

    @State private var isEditing = false
    @State private var draftDate = Date()
    @State private var draftLabel = ""

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Exam", isSample: isSample)
                if isEditing {
                    editor
                } else if let exam {
                    countdown(exam)
                } else {
                    HeroMetric("Not set")
                    ProgressEmptyText(canSetExam
                        ? "Add your exam's date to count down to it."
                        : "Once you've picked your route, you can add your exam's date here.")
                    Spacer(minLength: 0)
                    if canSetExam {
                        Button(action: beginEditing) {
                            Label("Set the Date", systemImage: "calendar.badge.plus")
                        }
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    }
                }
                if let errorMessage {
                    LearnErrorLine(message: errorMessage, onDismiss: onDismissError)
                }
                if isSample { SampleDataFootnote("An example exam.") }
            }
            .fillsCardHeight()
        }
    }

    @ViewBuilder
    private func countdown(_ exam: ExamCountdown) -> some View {
        let examName = exam.label?.isEmpty == false ? exam.label! : "your exam"
        switch exam.daysLeft {
        case ..<0:
            HeroMetric("Passed", caption: "\(examName) was \(TodayDates.examDateText(exam.date) ?? exam.date)")
        case 0:
            HeroMetric("Today", caption: examName, valueColor: Palette.almost)
        default:
            // The last week in Amber: close, worth knowing, never alarming.
            HeroMetric(exam.daysLeft, unit: exam.daysLeft == 1 ? "day" : "days", caption: "until \(examName)", valueColor: exam.daysLeft <= 7 ? Palette.almost : Palette.primaryText)
        }
        if exam.daysLeft >= 0, let dateText = TodayDates.examDateText(exam.date) {
            Label(dateText, systemImage: "calendar")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
        }
        Spacer(minLength: 0)
        if canSetExam {
            Button(action: beginEditing) {
                Label(exam.daysLeft < 0 ? "Set a New Date" : "Change", systemImage: "pencil")
            }
            .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
            .accessibilityLabel(exam.daysLeft < 0 ? "Set a new exam date" : "Change the exam date")
        }
    }

    private var editor: some View {
        VStack(alignment: .leading, spacing: 10) {
            DatePicker("Date", selection: $draftDate, in: Calendar.current.startOfDay(for: now)..., displayedComponents: .date)
                .datePickerStyle(.field)
                .labelsHidden()
                .accessibilityLabel("Exam date")
            TextField("Name, such as Engineering Maths II", text: $draftLabel)
                .textFieldStyle(.roundedBorder)
                .accessibilityLabel("Exam name, optional")
            HStack(spacing: 6) {
                Button("Save") { save(draftDate) }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                    .keyboardShortcut(.defaultAction)
                    .disabled(isSaving)
                Button("Cancel") { isEditing = false }
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    .keyboardShortcut(.cancelAction)
                if exam != nil {
                    Spacer(minLength: 0)
                    Button("Remove") { save(nil) }
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                        .help("Clear the exam date")
                }
            }
        }
    }

    private func beginEditing() {
        draftDate = exam.flatMap { TodayDates.date(fromCalendarDay: $0.date) }
            ?? Calendar.current.date(byAdding: .day, value: 30, to: now) ?? now
        draftLabel = exam?.label ?? ""
        isEditing = true
    }

    private func save(_ date: Date?) {
        let trimmedLabel = draftLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        onSave(date, date == nil || trimmedLabel.isEmpty ? nil : trimmedLabel)
        isEditing = false
    }
}

// MARK: - Streak

/// Days in a row with some learning, the best run, and twelve weeks as a heat map.
struct TodayStreakCard: View {
    let streak: StreakSummary?
    var isSample = false

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Streak", isSample: isSample)
                // Side by side when there's room, the heat map under the number when not.
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .top, spacing: 28) {
                        numbers
                        Spacer(minLength: 0)
                        heatMap
                    }
                    VStack(alignment: .leading, spacing: 14) {
                        numbers
                        heatMap
                    }
                }
                if isSample { SampleDataFootnote("An example streak.") }
            }
        }
    }

    private var practisedDayCount: Int {
        (streak?.days ?? []).filter { $0.active || $0.minutes > 0 }.count
    }

    private var numbers: some View {
        VStack(alignment: .leading, spacing: 10) {
            let current = streak?.current ?? 0
            HeroMetric(current, unit: current == 1 ? "day" : "days", caption: streak.flatMap { $0.longest > 0 ? "Best so far: \($0.longest) \($0.longest == 1 ? "day" : "days")" : nil })
            if let streak, practisedDayCount > 0 {
                Label(streak.activeToday ? "Done for today" : "Learn today to keep it going", systemImage: streak.activeToday ? "checkmark.circle" : "flame")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(streak.activeToday ? Palette.correct : Palette.secondaryText)
                Text("\(practisedDayCount) days learning in 12 weeks")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.tertiaryText)
            } else {
                Text("Your streak starts with your first session.")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.secondaryText)
            }
        }
        .fixedSize()
    }

    private var heatMap: some View {
        VStack(alignment: .trailing, spacing: 8) {
            StreakHeatMap(dailyLevels: TodayStreakLayout.dailyLevels(for: streak?.days ?? []), cellSize: 11, cellSpacing: 3)
            StreakHeatMapLegend(cellSize: 9)
        }
        .fixedSize()
    }
}

/// The streak's days laid out for StreakHeatMap: twelve Monday-to-Sunday
/// columns, the newest week (the one holding the bridge's last day) on the
/// right. Days after the last one, and before the first, are empty.
enum TodayStreakLayout {
    static func dailyLevels(for days: [ActivityDay], calendar: Calendar = .current) -> [Int] {
        let cellCount = StreakHeatMap.weekCount * StreakHeatMap.dayCount
        guard let newestDay = days.last, let newestDate = TodayDates.date(fromCalendarDay: newestDay.date, calendar: calendar) else {
            return Array(repeating: 0, count: cellCount)
        }
        var mondayFirstCalendar = calendar
        mondayFirstCalendar.firstWeekday = 2
        let newestWeekStart = mondayFirstCalendar.dateInterval(of: .weekOfYear, for: newestDate)?.start ?? newestDate
        guard let firstMonday = calendar.date(byAdding: .day, value: -7 * (StreakHeatMap.weekCount - 1), to: newestWeekStart) else {
            return Array(repeating: 0, count: cellCount)
        }
        let daysByDate = Dictionary(days.map { ($0.date, $0) }, uniquingKeysWith: { _, later in later })
        return (0..<cellCount).map { cellIndex in
            guard let cellDate = calendar.date(byAdding: .day, value: cellIndex, to: firstMonday),
                  let day = daysByDate[LearningController.calendarDayString(for: cellDate, calendar: calendar)] else { return 0 }
            return level(for: day)
        }
    }

    /// The heat map's five steps: none, then under 10, 20, 35 minutes, and more.
    static func level(for day: ActivityDay) -> Int {
        guard day.active || day.minutes > 0 else { return 0 }
        switch day.minutes {
        case ..<10: return 1
        case ..<20: return 2
        case ..<35: return 3
        default: return 4
        }
    }
}

// MARK: - Pieces

/// A card's short list of skills: a marker, the name, and a detail ("Class 10",
/// "from class 8") on the right; when any name wouldn't fit beside its
/// detail, every detail goes under its name, so a card's lines always match.
struct TodaySkillList: View {
    struct Line {
        let id: String
        let skill: String
        let detail: String
    }

    let lines: [Line]
    var markerSystemImageName: String?
    let markerColor: Color
    /// Each row opens its skill (the Map), when set; plain rows otherwise.
    var onOpenSkill: ((String) -> Void)?
    /// What opening a row does, for VoiceOver ("Shows it on your map").
    var openSkillHint: String?

    var body: some View {
        ViewThatFits(in: .horizontal) {
            list(detailsUnderNames: false)
            list(detailsUnderNames: true)
        }
    }

    private func list(detailsUnderNames: Bool) -> some View {
        VStack(alignment: .leading, spacing: detailsUnderNames ? 9 : 7) {
            ForEach(lines, id: \.id) { line in
                if let onOpenSkill {
                    Button(action: { onOpenSkill(line.id) }) {
                        row(line, detailsUnderNames: detailsUnderNames)
                    }
                    .buttonStyle(CognifyRowLinkButtonStyle())
                    .help(openSkillHint ?? "")
                    .accessibilityHint(openSkillHint ?? "")
                } else {
                    row(line, detailsUnderNames: detailsUnderNames)
                        .accessibilityElement(children: .combine)
                }
            }
        }
    }

    private func row(_ line: Line, detailsUnderNames: Bool) -> some View {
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
        .contentShape(Rectangle())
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
            .lineLimit(fitsWhole ? 1 : 2)
            .truncationMode(.tail)
            .fixedSize(horizontal: fitsWhole, vertical: !fitsWhole)
    }

    private func detailText(_ detail: String) -> some View {
        Text(detail)
            .font(CognifyDesign.Typography.meta)
            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            .lineLimit(1)
            .fixedSize()
    }
}

// MARK: - Dates

/// Today's dates in words, against a given "now" (a fixed one in snapshots).
enum TodayDates {
    /// A YYYY-MM-DD day at its start, in the student's calendar.
    static func date(fromCalendarDay dayString: String, calendar: Calendar = .current) -> Date? {
        let parts = dayString.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    /// "today", "yesterday", "on Tuesday", "on 3 Nov".
    static func relativeDay(_ date: Date, now: Date, calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        switch days {
        case 0: return "today"
        case 1: return "yesterday"
        case -1: return "tomorrow"
        case 2..<7: return "on \(date.formatted(.dateTime.weekday(.wide)))"
        case -6 ... -2: return "on \(date.formatted(.dateTime.weekday(.wide)))"
        default: return "on \(date.formatted(.dateTime.day().month(.abbreviated)))"
        }
    }

    /// "Next review tomorrow." (nil without one).
    static func nextReviewText(_ isoTimestamp: String?, now: Date) -> String? {
        guard let isoTimestamp, let nextReview = ChatTimestampFormatter.date(fromISO8601: isoTimestamp) else { return nil }
        let day = relativeDay(nextReview, now: now)
        return "Next review \(day)."
    }

    /// "seen yesterday".
    static func seenText(_ isoTimestamp: String, now: Date) -> String? {
        guard let seenAt = ChatTimestampFormatter.date(fromISO8601: isoTimestamp) else { return nil }
        return "seen \(relativeDay(seenAt, now: now))"
    }

    /// "Thursday 24 December" from "2026-12-24".
    static func examDateText(_ dayString: String) -> String? {
        date(fromCalendarDay: dayString)?.formatted(.dateTime.weekday(.wide).day().month(.wide))
    }

    /// "from class 8" from "Class 8", the way the Map labels a gap.
    static func fromGradeText(_ gradeLabel: String) -> String {
        let label = gradeLabel.hasPrefix("Class ") ? "class " + gradeLabel.dropFirst("Class ".count) : gradeLabel
        return "from \(label)"
    }
}
