//
//  LearnView.swift
//  Cognify
//
//  Learn: sessions with the tutor (plan §5, §6.4, §7; Phase 5). Three pages:
//
//  - Start: how long (10, 20 or 30 minutes) and, optionally, a subject, so
//    the tutor teaches from its materials and lessons; today's plan; Start
//    (or Carry on, for a session left unfinished today; the bridge resumes
//    it). Before the placement test there's nothing to plan from, so it says
//    what to do first (the same next step as Today's hero card), and a chat
//    can be started in the meantime.
//  - The session (LearnSessionView.swift): its header over the tutor chat's
//    own conversation, with the practice card at the end.
//  - The summary, when the session ends: what was practised, mastered, and
//    what comes next time.
//
//  Starting a session is LearningController's: it plans the session in a
//  new chat, asks the window for Learn, and the coordinator opens the chat
//  and sends the first turn.
//

import SwiftUI

struct LearnView: View {
    /// The student's learning state and the active chat's tutor session.
    let learning: LearningController
    /// Starts a new chat and shows it (the window's own New Chat).
    let onStartChat: () -> Void
    /// The talk key as the composer names it ("fn", "Right Option").
    let pushToTalkKeyName: String

    /// A summary the student closed (Done); the next session's replaces it anyway.
    @State private var dismissedSummarySessionID: String?

    var body: some View {
        page
            .remembersUnfinishedTutorSession(learning)
    }

    @ViewBuilder
    private var page: some View {
        let companionCoordinator = LearnCoordinatorDirectory.coordinator(for: learning)
        if let tutor = learning.tutor, tutor.status != .finished, let companionCoordinator {
            LearnSessionScreen(learning: learning, tutor: tutor, companionCoordinator: companionCoordinator)
        } else if let summary = learning.tutorSummary, summary.tutorSessionId != dismissedSummarySessionID {
            FullWindowScreenScroll {
                LearnSessionSummaryContent(
                    summary: summary,
                    skillName: { learning.skill(withID: $0)?.name },
                    isSample: learning.isShowingSampleData,
                    onBackToToday: { learning.requestWindowScreen(.today) },
                    onOpenChat: { learning.requestWindowScreen(.conversation) },
                    onStartAnother: {
                        dismissedSummarySessionID = summary.tutorSessionId
                        learning.takeNextStep(.ready, projectID: LearnPreferences.chosenSubjectID, sessionMinutes: LearnPreferences.sessionMinutes)
                    },
                    onDone: { dismissedSummarySessionID = summary.tutorSessionId }
                )
            }
        } else if let companionCoordinator {
            LearnStartPageReadingSubjects(
                projectsSession: companionCoordinator.projectsSession,
                learning: learning,
                onStartChat: onStartChat,
                pushToTalkKeyName: pushToTalkKeyName
            )
        } else {
            LearnStartPage(learning: learning, subjects: [], onStartChat: onStartChat, pushToTalkKeyName: pushToTalkKeyName)
        }
    }
}

/// The session length and subject last chosen (UserDefaults), so Start offers them again.
enum LearnPreferences {
    static let sessionMinutesKey = "learnSessionMinutes"
    static let subjectIDKey = "learnSessionSubjectID"
    static let sessionLengthChoices = [10, 20, 30]
    static let defaultSessionMinutes = 20

    static var sessionMinutes: Int {
        let stored = UserDefaults.standard.integer(forKey: sessionMinutesKey)
        return sessionLengthChoices.contains(stored) ? stored : defaultSessionMinutes
    }

    static var chosenSubjectID: String? {
        let stored = UserDefaults.standard.string(forKey: subjectIDKey) ?? ""
        return stored.isEmpty ? nil : stored
    }
}

/// The start page with the subjects to offer, followed as they load and change.
private struct LearnStartPageReadingSubjects: View {
    @ObservedObject var projectsSession: ProjectsSession
    let learning: LearningController
    let onStartChat: () -> Void
    let pushToTalkKeyName: String

    var body: some View {
        LearnStartPage(learning: learning, subjects: projectsSession.projects, onStartChat: onStartChat, pushToTalkKeyName: pushToTalkKeyName)
    }
}

/// The start page, connected: reads the learning state and runs the choices.
private struct LearnStartPage: View {
    let learning: LearningController
    let subjects: [ProjectSummary]
    let onStartChat: () -> Void
    let pushToTalkKeyName: String

    @AppStorage(LearnPreferences.sessionMinutesKey) private var sessionMinutes = LearnPreferences.defaultSessionMinutes
    @AppStorage(LearnPreferences.subjectIDKey) private var chosenSubjectID = ""
    @AppStorage(LearnUnfinishedSession.defaultsKey) private var unfinishedSessionStorage = ""

    /// A subject that's gone (its folder moved away) is no choice.
    private var validChosenSubjectID: String? {
        subjects.contains { $0.projectId == chosenSubjectID } ? chosenSubjectID : nil
    }

    var body: some View {
        let state = LearnStartState(
            learning: learning,
            subjects: subjects.map { LearnSubjectChoice(id: $0.projectId, name: $0.name) },
            sessionMinutes: LearnPreferences.sessionLengthChoices.contains(sessionMinutes) ? sessionMinutes : LearnPreferences.defaultSessionMinutes,
            chosenSubjectID: validChosenSubjectID,
            unfinishedSession: learning.isShowingSampleData ? nil : LearnUnfinishedSession.resumable(from: unfinishedSessionStorage, now: Date())
        )
        FullWindowScreenScroll {
            LearnScreenContent(state: state, onAction: perform, onStartChat: onStartChat, pushToTalkKeyName: pushToTalkKeyName)
        }
    }

    private func perform(_ action: LearnStartAction) {
        switch action {
        case .startSession:
            learning.dismissError()
            learning.takeNextStep(.ready, projectID: validChosenSubjectID, sessionMinutes: sessionMinutes)
        case .chooseMinutes(let minutes):
            sessionMinutes = minutes
        case .chooseSubject(let subjectID):
            chosenSubjectID = subjectID ?? ""
        case .takeNextStep(let step):
            learning.dismissError()
            learning.takeNextStep(step)
        case .dismissError:
            learning.dismissError()
        }
    }
}

// MARK: - Start Page

/// A subject the session can teach from.
struct LearnSubjectChoice: Identifiable, Equatable {
    let id: String
    let name: String
}

/// What the student chose or pressed on the start page.
enum LearnStartAction: Equatable {
    case startSession
    case chooseMinutes(Int)
    /// nil: no subject.
    case chooseSubject(String?)
    case takeNextStep(TodayHeroState)
    case dismissError
}

/// What the start page shows, as plain values.
struct LearnStartState {
    var nextStep: TodayHeroState?
    var availability: LearningDataAvailability = .available
    /// False once the bridge said tutor sessions aren't built yet.
    var tutorSessionsAvailable = true
    var planPreview: [PlanPreviewItem] = []
    var plannedMinutes: Double?
    var subjects: [LearnSubjectChoice] = []
    var sessionMinutes = LearnPreferences.defaultSessionMinutes
    var chosenSubjectID: String?
    var unfinishedSession: LearnUnfinishedSession?
    var isStartingSession = false
    /// The next step (route, placement) is on its way.
    var isTakingStep = false
    var errorMessage: String?
    var graphMessage: String?
    var placementProgress: (answered: Int, aboutTotal: Int)?
    var isSample = false

    /// Ready, nothing known yet, and the sample's subjects: what the window's snapshot draws.
    static var sample: LearnStartState {
        LearnStartState(
            nextStep: .ready,
            planPreview: LearningSampleData.heroReady.planPreview,
            plannedMinutes: LearningSampleData.heroReady.estimatedMinutes,
            subjects: [LearnSubjectChoice(id: "sample-maths-2", name: "Engineering Mathematics II"), LearnSubjectChoice(id: "sample-mechanics", name: "Engineering Mechanics")],
            sessionMinutes: 20,
            chosenSubjectID: "sample-maths-2",
            isSample: true
        )
    }
}

extension LearnStartState {
    init(learning: LearningController, subjects: [LearnSubjectChoice], sessionMinutes: Int, chosenSubjectID: String?, unfinishedSession: LearnUnfinishedSession?) {
        let nextStep = learning.nextStep
        self.init(
            nextStep: nextStep,
            // Nothing to plan from until the graph and the student are known: say why.
            availability: learning.graphStatus == nil ? learning.availability(of: .graph)
                : (learning.learner == nil && learning.today == nil ? learning.availability(of: .learner) : .available),
            tutorSessionsAvailable: learning.isBuilt(.tutor),
            planPreview: learning.today?.hero.planPreview ?? [],
            plannedMinutes: learning.today?.hero.estimatedMinutes,
            subjects: subjects,
            sessionMinutes: sessionMinutes,
            chosenSubjectID: chosenSubjectID,
            unfinishedSession: unfinishedSession,
            isStartingSession: learning.isStartingTutorSession,
            isTakingStep: nextStep.flatMap(LearningNextStepWords.activity).map(learning.isLoading) ?? false,
            errorMessage: learning.errorMessage(for: [.tutor, .placement, .enrolment]),
            graphMessage: learning.graphStatus?.message,
            placementProgress: learning.placementProgress,
            isSample: learning.isShowingSampleData
        )
    }
}

/// Learn's start page as a pure view.
struct LearnScreenContent: View {
    var state = LearnStartState.sample
    var onAction: (LearnStartAction) -> Void = { _ in }
    let onStartChat: () -> Void
    /// The talk key's name as the composer says it ("fn", "Right Option").
    var pushToTalkKeyName = "fn"
    /// Snapshots: hold the start card's glow at this moment.
    var fixedGlowTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: FullWindowScreenMetrics.sectionSpacing) {
            FullWindowScreenHeader(
                overline: "Tutor session",
                title: "Learn",
                subtitle: "Sessions with your tutor: it explains on the board as it talks, works examples with you, gives hints a step at a time and checks you've got it."
            )
            switch state.nextStep {
            case .ready?, .allCaughtUp?:
                startCard
            case let step? where state.availability == .available:
                beforeFirstSessionCard(step)
            default:
                waitingCard
            }
            howASessionGoesCard
        }
    }

    // MARK: Start

    private var resumes: Bool { state.unfinishedSession != nil }

    private var startCard: some View {
        CognifyCard(glowState: .highlight, fixedGlowTime: fixedGlowTime) {
            VStack(alignment: .leading, spacing: 16) {
                CardTitleLine(title: resumes ? "Carry on" : "Start a session", isSample: state.isSample, systemImageName: "sparkles")
                VStack(alignment: .leading, spacing: 4) {
                    Text(resumes ? "Carry on with today's session" : (state.nextStep == .allCaughtUp ? "Another session" : "Today's session"))
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                    if let unfinishedSession = state.unfinishedSession {
                        Text("You stopped at \(unfinishedSession.progressLine). It picks up from there.")
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(Palette.secondaryText)
                    } else if state.nextStep == .allCaughtUp {
                        Text("You've done today's session and nothing is due. Another one is fine too.")
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(Palette.secondaryText)
                    }
                }
                if !resumes {
                    lengthChooser
                    subjectChooser
                }
                if !state.planPreview.isEmpty && !resumes {
                    planPreview
                }
                startRow
                if state.isSample { SampleDataFootnote("An example plan. Yours is planned from your placement test and what's due.") }
            }
        }
    }

    private var lengthChooser: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("How long")
                .font(CognifyDesign.Typography.meta.weight(.semibold))
                .foregroundStyle(Palette.secondaryText)
            HStack(spacing: 6) {
                ForEach(LearnPreferences.sessionLengthChoices, id: \.self) { minutes in
                    LearnChoiceChip(title: "\(minutes) min", isSelected: state.sessionMinutes == minutes) {
                        onAction(.chooseMinutes(minutes))
                    }
                    .accessibilityLabel("\(minutes) minutes")
                }
            }
        }
    }

    private var subjectChooser: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Subject")
                .font(CognifyDesign.Typography.meta.weight(.semibold))
                .foregroundStyle(Palette.secondaryText)
            LearnChipFlowLayout(spacing: 6) {
                LearnChoiceChip(title: "None", isSelected: state.chosenSubjectID == nil) {
                    onAction(.chooseSubject(nil))
                }
                .accessibilityLabel("No subject")
                ForEach(state.subjects) { subject in
                    LearnChoiceChip(title: subject.name, systemImageName: "folder", isSelected: state.chosenSubjectID == subject.id) {
                        onAction(.chooseSubject(subject.id))
                    }
                }
            }
            Text(state.subjects.isEmpty
                 ? "Add a subject in the Library and its materials and lessons can be used here."
                 : "With a subject, the tutor teaches from its materials and lessons.")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(Palette.tertiaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var planPreview: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("Today's plan")
                    .font(CognifyDesign.Typography.meta.weight(.semibold))
                    .foregroundStyle(Palette.secondaryText)
                Spacer(minLength: 8)
                if let plannedMinutes = state.plannedMinutes {
                    Text("about \(Int(plannedMinutes.rounded())) min")
                        .font(CognifyDesign.Typography.metric(size: 12))
                        .foregroundStyle(Palette.tertiaryText)
                }
            }
            LearnPlanPreviewList(items: state.planPreview)
            if let plannedMinutes = state.plannedMinutes, Int(plannedMinutes.rounded()) > state.sessionMinutes + 2 {
                Text("A \(state.sessionMinutes)-minute session does the first parts; the rest waits for next time.")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var startRow: some View {
        HStack(spacing: 14) {
            Button(action: { onAction(.startSession) }) {
                if state.isStartingSession {
                    HStack(spacing: 7) {
                        ThinkingDots(color: Palette.textOnAccent)
                        Text("Planning…")
                    }
                } else {
                    Label(resumes ? "Carry On" : "Start", systemImage: "play.fill")
                }
            }
            .buttonStyle(CognifyProminentCapsuleButtonStyle())
            .disabled(state.isStartingSession || !state.tutorSessionsAvailable)
            .accessibilityHint(resumes ? "Picks up today's session where you stopped" : "Plans a \(state.sessionMinutes)-minute session and opens it here")
            statusLine
        }
    }

    @ViewBuilder
    private var statusLine: some View {
        if !state.tutorSessionsAvailable {
            Label("Tutor sessions aren't switched on in this version yet.", systemImage: "hourglass")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        } else if let errorMessage = state.errorMessage {
            LearnErrorLine(message: errorMessage) { onAction(.dismissError) }
        } else if state.isStartingSession {
            Text("Picking today's skills…")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.tertiaryText)
        }
    }

    // MARK: Before the first session

    private func beforeFirstSessionCard(_ step: TodayHeroState) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "Before your first session", isSample: state.isSample, systemImageName: "lock")
                Text(LearningNextStepWords.title(step))
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                if let detail = LearningNextStepWords.detail(step, graphMessage: state.graphMessage, placementProgress: state.placementProgress) {
                    Text(detail)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: 560, alignment: .leading)
                }
                if let actionTitle = LearningNextStepWords.actionTitle(step) {
                    HStack(spacing: 14) {
                        Button(action: { onAction(.takeNextStep(step)) }) {
                            Label(actionTitle, systemImage: LearningNextStepWords.actionSymbol(step))
                        }
                        .buttonStyle(CognifyProminentCapsuleButtonStyle())
                        .disabled(state.isTakingStep)
                        if let errorMessage = state.errorMessage {
                            LearnErrorLine(message: errorMessage) { onAction(.dismissError) }
                        }
                    }
                    .padding(.top, 2)
                }
                meanwhileChat
                    .padding(.top, 8)
            }
        }
    }

    private var waitingCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "Tutor session", systemImageName: "hourglass")
                HStack(spacing: 10) {
                    if state.availability != .notBuiltYet {
                        ThinkingDots(color: Palette.secondaryText)
                    }
                    Text(state.availability == .notBuiltYet ? "Tutor sessions aren't switched on in this version yet." : "Getting your tutor ready…")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                meanwhileChat
                    .padding(.top, 8)
            }
        }
    }

    /// A chat already explains, draws, guides and plays lessons: one is always a click away.
    private var meanwhileChat: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Meanwhile, a chat can explain anything, draw it on a board, guide you through an app step by step, and play lessons prepared from a subject's materials.")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 560, alignment: .leading)
            HStack(spacing: 14) {
                Button(action: onStartChat) {
                    Label("Start a Chat", systemImage: "square.and.pencil")
                }
                .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                .help("A new chat: hold \(pushToTalkKeyName) and talk, or type")
                Text("or hold \(pushToTalkKeyName) anywhere and talk")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.tertiaryText)
            }
        }
    }

    // MARK: How a session goes

    /// How the tutor teaches a new skill: a description, not data, so no Sample badge.
    private var howASessionGoesCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "How a session goes", systemImageName: "point.3.connected.trianglepath.dotted")
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(LearnSessionOutline.steps.enumerated()), id: \.offset) { stepIndex, outlineStep in
                        LearnOutlineStepRow(
                            stepNumber: stepIndex + 1,
                            step: outlineStep,
                            isLast: stepIndex == LearnSessionOutline.steps.count - 1
                        )
                    }
                }
                Text("Around a new skill: a warm-up you'll get right, reviews of what's due, and a few quick questions from earlier topics at the end.")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

// MARK: - Pieces

/// A choice among a few: a capsule, Violet with ink words when chosen.
struct LearnChoiceChip: View {
    let title: String
    var systemImageName: String?
    let isSelected: Bool
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let systemImageName {
                    Image(systemName: systemImageName)
                        .font(.system(size: 10, weight: .semibold))
                }
                Text(title)
                    .lineLimit(1)
            }
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(isSelected ? CognifyDesign.Palette.textOnAccent : CognifyDesign.Palette.primaryText)
            .padding(.horizontal, 12)
            .frame(height: 28)
            .background(Capsule().fill(isSelected ? CognifyDesign.Palette.accent : Color.white.opacity(isHovered ? 0.11 : 0.06)))
            .overlay(Capsule().strokeBorder(isSelected ? Color.white.opacity(0.2) : CognifyDesign.Palette.hairline, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isSelected)
        .pointingHandCursorOnHover()
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// Chips left to right, wrapping onto a new line when the next doesn't fit.
struct LearnChipFlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rowFrames(maximumWidth: proposal.width ?? .infinity, subviews: subviews)
        let width = rows.map(\.maxX).max() ?? 0
        let height = rows.last.map(\.maxY) ?? 0
        return CGSize(width: proposal.width.map { min($0, width) } ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let frames = rowFrames(maximumWidth: bounds.width, subviews: subviews)
        for (subviewIndex, frame) in frames.enumerated() {
            subviews[subviewIndex].place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    /// Each subview's frame, row by row (one frame per subview, in order).
    private func rowFrames(maximumWidth: CGFloat, subviews: Subviews) -> [CGRect] {
        var frames: [CGRect] = []
        var cursor = CGPoint.zero
        var rowHeight: CGFloat = 0
        for subview in subviews {
            var size = subview.sizeThatFits(.unspecified)
            size.width = min(size.width, maximumWidth)
            if cursor.x > 0, cursor.x + size.width > maximumWidth {
                cursor = CGPoint(x: 0, y: cursor.y + rowHeight + spacing)
                rowHeight = 0
            }
            frames.append(CGRect(origin: cursor, size: size))
            cursor.x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
        return frames
    }
}

/// Today's plan as a short list: each part's kind, its title and minutes.
struct LearnPlanPreviewList: View {
    let items: [PlanPreviewItem]

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(alignment: .firstTextBaseline, spacing: 9) {
                    Image(systemName: LearnSessionWords.segmentKindSymbol(item.kind))
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                        .frame(width: 16)
                        .accessibilityHidden(true)
                    Text(item.title)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Spacer(minLength: 8)
                    Text("\(LearnPlanPreviewList.minutesText(item.estimatedMinutes)) min")
                        .font(CognifyDesign.Typography.metric(size: 12))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                        .fixedSize()
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    /// Whole minutes, or a half ("4.5").
    static func minutesText(_ minutes: Double) -> String {
        let halves = (minutes * 2).rounded() / 2
        return halves == halves.rounded() ? "\(Int(halves))" : halves.formatted(.number.precision(.fractionLength(1)))
    }
}

/// A failure in the bridge's plain words, with a way to put it away.
struct LearnErrorLine: View {
    let message: String
    let onDismiss: () -> Void

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(CognifyDesign.Palette.problem)
                .accessibilityHidden(true)
            Text(message)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .padding(4)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Dismiss")
            .accessibilityLabel("Dismiss")
        }
        .font(CognifyDesign.Typography.body)
        .accessibilityElement(children: .contain)
    }
}

/// One step of how a session goes: a numbered dot on a thread, and what happens.
private struct LearnOutlineStepRow: View {
    let stepNumber: Int
    let step: LearnSessionOutline.Step
    let isLast: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(spacing: 0) {
                Text("\(stepNumber)")
                    .font(CognifyDesign.Typography.metric(size: 12))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .frame(width: 24, height: 24)
                    .background(Circle().fill(CognifyDesign.Palette.selectedFill))
                    .overlay(Circle().strokeBorder(CognifyDesign.Palette.selectedRim, lineWidth: 1))
                if !isLast {
                    Rectangle()
                        .fill(CognifyDesign.Palette.strongHairline)
                        .frame(width: 1)
                        .frame(maxHeight: .infinity)
                }
            }
            VStack(alignment: .leading, spacing: 3) {
                Label(step.title, systemImage: step.systemImageName)
                    .font(CognifyDesign.Typography.body.weight(.semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                Text(step.detail)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.top, 3)
            .padding(.bottom, isLast ? 0 : 14)
        }
        // As tall as its words: the thread then fills exactly that, rather than reaching for any space offered.
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}

/// How the tutor teaches a new skill (plan §5): the five steps of the session header's track.
enum LearnSessionOutline {
    struct Step {
        let title: String
        let detail: String
        let systemImageName: String
    }

    static let steps = [
        Step(title: "Brief", detail: "What you're learning and why it matters, in a sentence or two.", systemImageName: "text.bubble"),
        Step(title: "Teach", detail: "Explained on the board as the tutor talks, from what you already know.", systemImageName: "scribble.variable"),
        Step(title: "Worked example", detail: "One worked through in front of you, step by step.", systemImageName: "list.number"),
        Step(title: "Guided practice", detail: "Your turn, with some steps filled in at first, then fewer.", systemImageName: "pencil.and.list.clipboard"),
        Step(title: "On your own", detail: "One with no help, to check it's yours. Hints are always there before this.", systemImageName: "hand.raised"),
    ]
}
