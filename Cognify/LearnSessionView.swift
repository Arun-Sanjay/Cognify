//
//  LearnSessionView.swift
//  Cognify
//
//  A tutor session on Learn (plan §6.4, Phase 5): the session's header over
//  the tutor chat's own conversation, so voice, the board, pointing, guides
//  and interruptions work exactly as in Chats. The tutor's practice card sits
//  at the end of the conversation (LearnPracticeCard.swift). The session's
//  end shows its summary.
//
//    ╭ TUTOR SESSION · PART 3 OF 5          12 of about 28 min  (End) ╮
//    │ Simplify surds                                                 │
//    │ ✓ Brief ─ ✓ Teach ─ ✓ Worked example ─ ◉ Guided practice ─ ○ On │
//    │ ▰▰ ▰▰▰ ▰▰▰▰▰▰▰▰▰▰▰▰ ▱▱▱ ▱▱▱▱                                   │
//    ╰────────────────────────────────────────────────────────────────╯
//    the conversation, the practice card at its end      │ the board,
//    ( 🎙 Hold fn to talk )  ( ⌨ Type… )                  │ when open
//
//  The header, the step track, the plan bar and the summary are pure views
//  of plain values (what tools/ui-snapshots draws); `LearnSessionScreen`
//  connects them to the coordinator.
//

import SwiftUI

// MARK: - The session (connected)

/// The running session in the window: header, the tutor chat's conversation
/// with its card, the composer, and the board beside them while one is open.
struct LearnSessionScreen: View {
    let learning: LearningController
    let tutor: TutorStateView
    @ObservedObject var companionCoordinator: CompanionCoordinator
    /// Observed directly, so the board pane follows a canvas opening and closing.
    @ObservedObject private var canvasSession: CanvasSession

    @State private var draft = ""
    @State private var isConfirmingEnd = false
    /// End session was confirmed and its reply hasn't come back.
    @State private var isEnding = false

    init(learning: LearningController, tutor: TutorStateView, companionCoordinator: CompanionCoordinator) {
        self.learning = learning
        self.tutor = tutor
        self.companionCoordinator = companionCoordinator
        _canvasSession = ObservedObject(wrappedValue: companionCoordinator.canvasSession)
    }

    private var isShowingCanvas: Bool {
        canvasSession.activeCanvas.map { !$0.isLive } ?? false
    }

    var body: some View {
        HStack(spacing: 0) {
            VStack(spacing: 0) {
                // Once a minute, for the time spent.
                TimelineView(.everyMinute) { timelineContext in
                    LearnSessionHeader(
                        tutor: tutor,
                        elapsedMinutes: LearnSessionHeader.minutesSince(tutor.startedAt, now: timelineContext.date),
                        isEnding: isEnding,
                        onEnd: { isConfirmingEnd = true }
                    )
                }
                .frame(maxWidth: FullAppView.conversationColumnMaximumWidth - 40)
                .padding(.horizontal, isShowingCanvas ? 14 : 24)
                .padding(.top, 12)
                .padding(.bottom, 2)
                ConversationMessageList(companionCoordinator: companionCoordinator, horizontalPadding: isShowingCanvas ? 20 : 32)
                    .environment(\.markdownProseStyle, .tutorProse)
                    .frame(maxWidth: FullAppView.conversationColumnMaximumWidth)
                ConversationComposer(companionCoordinator: companionCoordinator, draft: $draft)
                    .frame(maxWidth: FullAppView.conversationColumnMaximumWidth - 40)
                    .padding(.horizontal, isShowingCanvas ? 14 : 24)
                    .padding(.bottom, 10)
            }
            .frame(minWidth: isShowingCanvas ? 340 : nil, idealWidth: isShowingCanvas ? 400 : nil, maxWidth: isShowingCanvas ? 440 : .infinity)
            .frame(maxHeight: .infinity)
            if isShowingCanvas {
                CanvasPaneView(canvasSession: canvasSession, surfaceKind: .windowPane)
                    .padding(.horizontal, 14)
                    .padding(.top, 8)
                    .padding(.bottom, 14)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .transition(.move(edge: .trailing).combined(with: .opacity))
            }
        }
        .animation(CognifyDesign.Motion.islandOpen, value: isShowingCanvas)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(CognifyDesign.Palette.contentBlack)
        .environment(\.colorScheme, .dark)
        .confirmationDialog("End today's session?", isPresented: $isConfirmingEnd, titleVisibility: .visible) {
            Button("End Session") {
                isEnding = true
                Task {
                    await learning.endTutorSession()
                    isEnding = false
                }
            }
            Button("Keep Going", role: .cancel) {}
        } message: {
            Text("What you've done so far is saved, and the next session picks up from it.")
        }
    }
}

// MARK: - Header

/// The session's header: which part of today's plan it's on, the skill, the
/// step of the lesson, the plan as a bar, the time spent, and End session.
struct LearnSessionHeader: View {
    let tutor: TutorStateView
    /// Minutes since the session started (nil hides the time).
    var elapsedMinutes: Int?
    var isEnding = false
    var onEnd: () -> Void = {}

    private typealias Palette = CognifyDesign.Palette

    /// Whole minutes from an ISO 8601 time to `now`.
    static func minutesSince(_ isoTimestamp: String, now: Date) -> Int? {
        guard let startedAt = ChatTimestampFormatter.date(fromISO8601: isoTimestamp) else { return nil }
        return max(0, Int(now.timeIntervalSince(startedAt) / 60))
    }

    private var currentSegment: TutorSegmentView? {
        tutor.segments.first { $0.state == .current }
    }

    /// "Part 3 of 5" (Learn's own title already says it's a tutor session).
    private var overline: String {
        guard tutor.segmentCount > 0 else { return "Tutor session" }
        return "Part \(min(max(tutor.segmentNumber, 1), tutor.segmentCount)) of \(tutor.segmentCount)"
    }

    private var title: String {
        if let retrieval = tutor.retrieval {
            return "Quick recall, question \(retrieval.questionNumber) of \(retrieval.questionCount)"
        }
        return tutor.skillName ?? currentSegment?.title ?? "Today's session"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            // The time spent gives way first when the header is narrow.
            ViewThatFits(in: .horizontal) {
                topRow(showsTime: true)
                topRow(showsTime: false)
            }
            Text(title)
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let note = LearnSessionWords.note(for: tutor) {
                Label(note.text, systemImage: note.meaning.symbolName)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.secondaryText)
                    .labelStyle(LearnTintedIconLabelStyle(color: note.meaning.color))
                    .fixedSize(horizontal: false, vertical: true)
            }
            // Quick recall's title says what it is; the step would only repeat it.
            if tutor.retrieval == nil {
                LearnStepTrack(step: tutor.step)
            }
            LearnPlanProgressBar(segments: tutor.segments)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cognifyCardSurface()
        .accessibilityElement(children: .contain)
    }

    private func topRow(showsTime: Bool) -> some View {
        HStack(alignment: .center, spacing: 10) {
            OverlineLabel(overline)
                .lineLimit(1)
                .fixedSize()
            Spacer(minLength: 8)
            if showsTime, let elapsedMinutes {
                Text("\(elapsedMinutes) of about \(Int(tutor.estimatedMinutes.rounded())) min")
                    .font(CognifyDesign.Typography.metric(size: 12))
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(1)
                    .fixedSize()
                    .accessibilityLabel("\(elapsedMinutes) minutes so far, of about \(Int(tutor.estimatedMinutes.rounded()))")
            }
            Button(action: onEnd) {
                if isEnding {
                    HStack(spacing: 6) {
                        ThinkingDots(color: Palette.secondaryText)
                        Text("Ending…")
                    }
                } else {
                    Label("End Session", systemImage: "stop.circle")
                }
            }
            .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
            .disabled(isEnding)
            .help("End the session; what you've done is saved")
            .fixedSize()
        }
    }
}

/// A label whose icon has its own colour (the words stay readable grey).
struct LearnTintedIconLabelStyle: LabelStyle {
    let color: Color

    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            configuration.icon.foregroundStyle(color)
            configuration.title
        }
    }
}

// MARK: - Step Track

/// The lesson's steps for a new skill (brief → teach → worked example →
/// guided practice → on your own), with the current one lit Violet and the
/// ones before it ticked in Mint. Other steps (a review, a building-block
/// check, mastered) are one chip, since they have no sequence to show.
struct LearnStepTrack: View {
    let step: TutorStep?

    static let lessonSteps: [TutorStep] = [.brief, .teach, .workedExample, .guidedPractice, .independentCheck]

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        if let step, let currentIndex = Self.lessonSteps.firstIndex(of: step) {
            ViewThatFits(in: .horizontal) {
                track(currentIndex: currentIndex, namesEveryStep: true)
                track(currentIndex: currentIndex, namesEveryStep: false)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Step \(currentIndex + 1) of \(Self.lessonSteps.count): \(LearnSessionWords.stepTitle(step))")
        } else if let step, let chip = LearnSessionWords.stepChip(step) {
            Label(chip.text, systemImage: chip.systemImageName)
                .font(CognifyDesign.Typography.meta.weight(.semibold))
                .foregroundStyle(Palette.primaryText)
                .labelStyle(LearnTintedIconLabelStyle(color: chip.color))
                .padding(.horizontal, 10)
                .padding(.vertical, 4)
                .background(Capsule().fill(chip.color.opacity(0.14)))
                .overlay(Capsule().strokeBorder(chip.color.opacity(0.32), lineWidth: 1))
        }
    }

    /// Each step a dot and its name, joined by short lines; when the row is
    /// too narrow, only the current step keeps its name.
    private func track(currentIndex: Int, namesEveryStep: Bool) -> some View {
        HStack(spacing: 6) {
            ForEach(Array(Self.lessonSteps.enumerated()), id: \.offset) { stepIndex, lessonStep in
                if stepIndex > 0 {
                    Rectangle()
                        .fill(stepIndex <= currentIndex ? Palette.correct.opacity(0.5) : Palette.strongHairline)
                        .frame(width: namesEveryStep ? 10 : 14, height: 1)
                }
                HStack(spacing: 5) {
                    stepDot(isDone: stepIndex < currentIndex, isCurrent: stepIndex == currentIndex)
                    if namesEveryStep || stepIndex == currentIndex {
                        Text(LearnSessionWords.stepTitle(lessonStep))
                            .font(CognifyDesign.Typography.meta.weight(stepIndex == currentIndex ? .semibold : .regular))
                            .foregroundStyle(stepIndex == currentIndex ? Palette.primaryText : (stepIndex < currentIndex ? Palette.secondaryText : Palette.tertiaryText))
                            .lineLimit(1)
                            .fixedSize()
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func stepDot(isDone: Bool, isCurrent: Bool) -> some View {
        if isDone {
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Palette.correct)
        } else if isCurrent {
            Circle()
                .fill(Palette.accent)
                .frame(width: 7, height: 7)
                .padding(2)
                .overlay(Circle().strokeBorder(Palette.accent.opacity(0.5), lineWidth: 1))
        } else {
            Circle()
                .strokeBorder(Palette.strongHairline, lineWidth: 1)
                .frame(width: 11, height: 11)
        }
    }
}

// MARK: - Plan Progress

/// Today's plan as one bar: a piece per part, as wide as its minutes; done
/// parts Mint, the current one Violet, the rest a faint track. Under it,
/// the part now and the part next, in words.
struct LearnPlanProgressBar: View {
    let segments: [TutorSegmentView]

    private typealias Palette = CognifyDesign.Palette
    private static let gap: CGFloat = 3

    var body: some View {
        if !segments.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                GeometryReader { barGeometry in
                    let widths = Self.pieceWidths(for: segments, totalWidth: barGeometry.size.width)
                    HStack(spacing: Self.gap) {
                        ForEach(Array(segments.enumerated()), id: \.element.index) { segmentIndex, segment in
                            Capsule()
                                .fill(color(for: segment))
                                .frame(width: widths[segmentIndex])
                        }
                    }
                }
                .frame(height: 5)
                caption
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Today's plan")
            .accessibilityValue(accessibilitySummary)
        }
    }

    /// Each part's width in proportion to its minutes, at least 8 pt so a short part still shows.
    static func pieceWidths(for segments: [TutorSegmentView], totalWidth: CGFloat) -> [CGFloat] {
        guard !segments.isEmpty else { return [] }
        let available = max(0, totalWidth - gap * CGFloat(segments.count - 1))
        let minimumWidth = min(8, available / CGFloat(segments.count))
        let totalMinutes = segments.reduce(0) { $0 + max($1.estimatedMinutes, 0.5) }
        let proportionalWidth = available - minimumWidth * CGFloat(segments.count)
        return segments.map { segment in
            minimumWidth + proportionalWidth * CGFloat(max(segment.estimatedMinutes, 0.5) / totalMinutes)
        }
    }

    private func color(for segment: TutorSegmentView) -> Color {
        switch segment.state {
        case .done: segment.result == .deferred ? Palette.almost.opacity(0.7) : Palette.correct.opacity(0.8)
        case .current: Palette.accent
        case .upcoming, .unrecognized: Color.white.opacity(0.08)
        }
    }

    private var currentSegment: TutorSegmentView? { segments.first { $0.state == .current } }
    private var nextSegment: TutorSegmentView? { segments.first { $0.state == .upcoming } }

    /// What comes after this part (the title above already names this one).
    @ViewBuilder
    private var caption: some View {
        if let nextSegment {
            HStack(spacing: 6) {
                Text("Up next")
                    .fontWeight(.semibold)
                    .foregroundStyle(Palette.secondaryText)
                Text(nextSegment.title)
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .font(CognifyDesign.Typography.meta)
        } else if currentSegment != nil {
            Text("The last part of today's plan")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(Palette.tertiaryText)
        }
    }

    private var accessibilitySummary: String {
        let doneCount = segments.filter { $0.state == .done }.count
        var summary = "\(doneCount) of \(segments.count) parts done"
        if let currentSegment { summary += "; now \(currentSegment.title)" }
        if let nextSegment { summary += "; next \(nextSegment.title)" }
        return summary
    }
}

// MARK: - Words

/// How the tutor's steps, parts and results read to the student.
enum LearnSessionWords {
    static func stepTitle(_ step: TutorStep) -> String {
        switch step {
        case .brief: "Brief"
        case .teach: "Teach"
        case .workedExample: "Worked example"
        case .guidedPractice: "Guided practice"
        case .independentCheck: "On your own"
        case .prerequisiteProbe: "Building block"
        case .practice: "Practice"
        case .mastered: "Mastered"
        case .checked: "Checked"
        case .deferred: "Next time"
        case .done: "Done"
        case .unrecognized: "Session"
        }
    }

    struct StepChip {
        let text: String
        let systemImageName: String
        let color: Color
    }

    /// A step that isn't one of the lesson's five, as a chip.
    static func stepChip(_ step: TutorStep) -> StepChip? {
        let palette = CognifyDesign.Palette.self
        switch step {
        case .prerequisiteProbe: return StepChip(text: "Checking a building block", systemImageName: "square.stack.3d.down.right", color: palette.info)
        case .practice: return StepChip(text: "Practice", systemImageName: "pencil.and.list.clipboard", color: palette.info)
        case .mastered: return StepChip(text: "Mastered", systemImageName: "checkmark.seal.fill", color: palette.correct)
        case .checked: return StepChip(text: "Checked", systemImageName: "checkmark.circle.fill", color: palette.correct)
        case .deferred: return StepChip(text: "Saved for next time", systemImageName: "bookmark.fill", color: palette.almost)
        case .done: return StepChip(text: "Done", systemImageName: "checkmark.circle.fill", color: palette.correct)
        case .brief, .teach, .workedExample, .guidedPractice, .independentCheck, .unrecognized: return nil
        }
    }

    static func segmentKindTitle(_ kind: PlannedSegmentKind) -> String {
        switch kind {
        case .quickWin: "Warm-up"
        case .review: "Review"
        case .newSkill: "New skill"
        case .noHelpCheck: "On your own"
        case .retrieval: "Quick recall"
        case .unrecognized: "Part"
        }
    }

    static func segmentKindSymbol(_ kind: PlannedSegmentKind) -> String {
        switch kind {
        case .quickWin: "bolt"
        case .review: "arrow.triangle.2.circlepath"
        case .newSkill: "sparkles"
        case .noHelpCheck: "hand.raised"
        case .retrieval: "brain"
        case .unrecognized: "circle"
        }
    }

    /// Each kind of part has its colour: the plan's bars and icons.
    static func segmentKindColor(_ kind: PlannedSegmentKind) -> Color {
        switch kind {
        case .quickWin: CognifyDesign.Palette.spectrumAmber
        case .review: CognifyDesign.Palette.spectrumIndigo
        case .newSkill: CognifyDesign.Palette.spectrumViolet
        case .noHelpCheck: CognifyDesign.Palette.spectrumRose
        case .retrieval: CognifyDesign.Palette.spectrumMint
        case .unrecognized: CognifyDesign.Palette.secondaryText
        }
    }

    /// A part's result as a meaning and a word or two.
    static func result(_ result: TutorSegmentResult) -> (meaning: CognifyMeaning, text: String) {
        switch result {
        case .mastered: (.correct, "Mastered")
        case .checked: (.correct, "Checked")
        case .correct: (.correct, "Right")
        case .wrong: (.wrong, "Not yet")
        case .deferred: (.almost, "Next time")
        case .skipped: (.info, "Skipped")
        case .stopped: (.info, "Stopped")
        case .unrecognized: (.info, "Done")
        }
    }

    struct Note {
        let meaning: CognifyMeaning
        let text: String
    }

    /// A line under the title when the session is doing something the student should know about.
    static func note(for tutor: TutorStateView) -> Note? {
        switch tutor.remediation {
        case .wrapUp:
            return Note(meaning: .almost, text: "This one's taking a while: a last go, then we move on.")
        case .moveOn:
            return Note(meaning: .almost, text: "Moving on for today. It comes back in your next session.")
        case .none, .within, .unrecognized:
            break
        }
        if let returnsToSkillName = tutor.returnsToSkillName {
            return Note(meaning: .info, text: "A building block first, then back to \(returnsToSkillName).")
        }
        return nil
    }
}

// MARK: - Summary

/// What the session did: the parts practised with their results, what was
/// mastered, and what comes next time. When the tutor suggests using more
/// English next time, that comes first, as a question for the student.
struct LearnSessionSummaryContent: View {
    let summary: TutorSessionSummaryView
    /// A skill's name from its id (the graph's), or nil when the graph doesn't know it.
    var skillName: (String) -> String? = { _ in nil }
    var isSample = false
    /// The tutor's offer to move a step toward English (never applied without a yes).
    var englishStageSuggestion: LearnEnglishStageSuggestion?
    var onBackToToday: () -> Void = {}
    var onOpenChat: () -> Void = {}
    var onStartAnother: () -> Void = {}
    var onDone: () -> Void = {}
    var onEnglishStageSuggestion: (_ accepts: Bool) -> Void = { _ in }

    private typealias Palette = CognifyDesign.Palette

    private var masteredNames: [String] {
        summary.masteredSkillIds.map(name(of:))
    }

    private var practisedSkillCount: Int {
        Set(summary.segments.map(\.skillId)).count
    }

    private var subtitle: String {
        let minutes = Int(summary.minutes.rounded())
        let minutesText = minutes == 1 ? "1 minute" : "\(minutes) minutes"
        let skillsText = practisedSkillCount == 1 ? "1 skill practised" : "\(practisedSkillCount) skills practised"
        return "\(minutesText), \(skillsText)."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: FullWindowScreenMetrics.sectionSpacing) {
            FullWindowScreenHeader(
                overline: "Tutor session",
                title: summary.endedEarly ? "Session ended early" : "Session done",
                subtitle: subtitle
            )
            if let englishStageSuggestion {
                LearnEnglishStageSuggestionCard(suggestion: englishStageSuggestion, isSample: isSample, onAnswer: onEnglishStageSuggestion)
            }
            practisedCard
            FullWindowCardRow(minimumCardWidth: 260) {
                masteredCard
                nextTimeCard
            }
            HStack(spacing: 10) {
                Button(action: onBackToToday) {
                    Label("Back to Today", systemImage: "sun.max")
                }
                .buttonStyle(CognifyProminentCapsuleButtonStyle())
                Button(action: onOpenChat) {
                    Label("Open the Chat", systemImage: "bubble.left.and.text.bubble.right")
                }
                .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                .help("The session's conversation, with everything that was said and drawn")
                Button(action: onStartAnother) {
                    Label("Another Session", systemImage: "play")
                }
                .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                Spacer(minLength: 0)
                Button("Done", action: onDone)
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                    .help("Back to Learn")
            }
        }
    }

    private var practisedCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "What you practised", isSample: isSample, systemImageName: "list.bullet")
                if summary.segments.isEmpty {
                    Text("The session ended before the first part.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                } else {
                    VStack(alignment: .leading, spacing: 9) {
                        ForEach(Array(summary.segments.enumerated()), id: \.offset) { _, segment in
                            practisedRow(segment)
                        }
                    }
                }
                if isSample { SampleDataFootnote("An example session. Yours shows here when a session ends.") }
            }
        }
    }

    private func practisedRow(_ segment: TutorSegmentSummary) -> some View {
        let result = LearnSessionWords.result(segment.result)
        return HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: LearnSessionWords.segmentKindSymbol(segment.kind))
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(LearnSessionWords.segmentKindColor(segment.kind))
                .frame(width: 16)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(segment.skillName)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(LearnSessionWords.segmentKindTitle(segment.kind))
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.tertiaryText)
            }
            Spacer(minLength: 8)
            Label(result.text, systemImage: result.meaning.symbolName)
                .font(CognifyDesign.Typography.meta.weight(.semibold))
                .foregroundStyle(Palette.primaryText)
                .labelStyle(LearnTintedIconLabelStyle(color: result.meaning.color))
                .fixedSize()
        }
        .accessibilityElement(children: .combine)
    }

    private var masteredCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "Mastered", isSample: isSample, systemImageName: "checkmark.seal")
                if masteredNames.isEmpty {
                    // No big zero after an honest session: what they did is on its way to counting.
                    Text("On its way")
                        .font(CognifyDesign.Typography.title)
                        .foregroundStyle(Palette.primaryText)
                    Text("What you got right today counts. A skill is mastered after several right answers on your own, on different problems.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    HeroMetric(masteredNames.count, unit: masteredNames.count == 1 ? "skill" : "skills", valueColor: Palette.correct)
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(masteredNames, id: \.self) { name in
                            Label(name, systemImage: CognifyMeaning.correct.symbolName)
                                .font(CognifyDesign.Typography.body)
                                .foregroundStyle(Palette.primaryText)
                                .labelStyle(LearnTintedIconLabelStyle(color: Palette.correct))
                        }
                    }
                }
                Spacer(minLength: 0)
            }
            .fillsCardHeight()
        }
    }

    private var nextTimeCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "Next time", isSample: isSample, systemImageName: "calendar")
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(nextTimeLines, id: \.self) { line in
                        Text(line)
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(Palette.primaryText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
            }
            .fillsCardHeight()
        }
    }

    private var nextTimeLines: [String] {
        var lines: [String] = []
        if let resumeSkillID = summary.resumeSkillId {
            lines.append("Pick up \(name(of: resumeSkillID)) where you left off.")
        }
        let deferredNames = summary.deferredSkillIds.filter { $0 != summary.resumeSkillId }.map(name(of:))
        if !deferredNames.isEmpty {
            lines.append("Back to \(Self.list(deferredNames)) with a fresh look.")
        }
        if lines.isEmpty {
            lines.append("Your next plan builds on today: reviews of what you learned, and the next skills you're ready for.")
        }
        return lines
    }

    private func name(of skillID: String) -> String {
        if let graphName = skillName(skillID) { return graphName }
        return summary.segments.first { $0.skillId == skillID }?.skillName ?? skillID
    }

    /// "A", "A and B", "A, B and C".
    static func list(_ names: [String]) -> String {
        switch names.count {
        case 0: ""
        case 1: names[0]
        default: names.dropLast().joined(separator: ", ") + " and " + (names.last ?? "")
        }
    }
}
