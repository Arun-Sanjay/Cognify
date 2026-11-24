//
//  PracticeView.swift
//  Cognify
//
//  Practice: free practice by skill, with maths input (plan §7, Phase 3;
//  docs/learning-protocol.md decision 6). The "next best skill" (the
//  bridge's best next step toward the student's goals) or any skill picked
//  from the list; the practice card with the maths field (or the choices);
//  Check; a hint ladder of up to four rungs, built from the item's own
//  solution, that says what a hint costs (the attempt no longer counts as
//  done on your own); I don't know; feedback in the meaning colours (Mint
//  right, Amber couldn't read it, soft red wrong; never a full-screen flash);
//  the worked solution once the attempt is over; how mastery moved, counting
//  to its new value. Practice never calls Claude: the bridge grades by
//  answer key or CAS.
//
//  "Due reviews" opens the review session (ReviewSessionView) over the
//  window. Before there's a graph, a route or a bridge, the page says so
//  plainly and points at what to do (the track setup for a route).
//
//  A Map skill's "practise" (or a Shortcut, or a cognify:// link) arrives as
//  `learning.windowRequest` (.practice(skillID:)); this screen acts on each
//  request once (PracticeSessionMemory remembers which), by asking for a
//  question on that skill. If an unanswered question on that skill is
//  already on screen it stays; if the screen is busy (a check on its way),
//  the request waits for it.
//

import AppKit
import SwiftUI

// MARK: - The View

struct PracticeView: View {
    /// Practice items and their feedback (`learning.practiceAttempt`).
    let learning: LearningController

    @State private var filter: PracticeSkillFilter?
    @State private var showsAllSkills = false
    @State private var pendingAction: PracticePendingAction?
    @State private var selectedChoiceID: String?
    @State private var questionShownAt = Date()
    /// A window request's skill that came while an answer was on its way: practised once it's back.
    @State private var waitingRequestSkillID: String?

    /// The student's own (emptied once the student changes: erased, then enrolled again).
    private var memory: PracticeSessionMemory { PracticeSessionMemory.shared.forStudent(learning.student?.studentId) }

    var body: some View {
        FullWindowScreenScroll {
            PracticeScreenContent(state: state, actions: actions)
        }
        // A flow (reviews, track setup) drawn over the window covers this
        // screen but doesn't remove it: its Return shortcuts (Check, Next)
        // and its maths field must not take the flow's keystrokes.
        .disabled(isCoveredByFlow)
        .accessibilityHidden(isCoveredByFlow)
        .onChange(of: isCoveredByFlow) { _, isCovered in
            if isCovered { giveUpTheKeyboard() }
        }
        .onAppear {
            attemptDidChange(to: learning.practiceAttempt?.attemptId)
            handle(learning.windowRequest)
        }
        .onChange(of: learning.windowRequest) { _, request in handle(request) }
        .onChange(of: learning.practiceAttempt?.attemptId) { _, attemptID in attemptDidChange(to: attemptID) }
        .onChange(of: pendingAction) { _, action in
            guard action == nil, let skillID = waitingRequestSkillID else { return }
            waitingRequestSkillID = nil
            practise(skillID: skillID)
        }
    }

    private var state: PracticeScreenState {
        PracticeScreenState.make(
            learning: learning,
            filter: filter,
            showsAllSkills: showsAllSkills,
            pendingAction: pendingAction,
            draftLatex: learning.practiceAttempt.map { memory.draftLatex(forQuestion: $0.attemptId) } ?? "",
            selectedChoiceID: selectedChoiceID,
            checksSent: learning.practiceAttempt.map { memory.checksSent(forQuestion: $0.attemptId) }
        )
    }

    private var actions: PracticeScreenActions {
        PracticeScreenActions(
            practise: { skillID in practise(skillID: skillID) },
            setFilter: { newFilter in
                filter = newFilter
                showsAllSkills = false
            },
            toggleShowsAllSkills: { showsAllSkills.toggle() },
            startReviews: { learning.present(.reviewSession) },
            setUpRoute: { learning.present(.trackSetup) },
            chooseAnotherSkill: {
                // A check or the next question on its way would put the question back when it lands.
                guard pendingAction == nil else { return }
                memory.chosenSkillID = nil
                learning.endPractice()
            },
            getNewQuestion: {
                guard pendingAction == nil else { return }
                learning.dismissError()
                learning.endPractice()
                run(.next) { await learning.nextPractice(skillID: memory.chosenSkillID) }
            },
            dismissError: { learning.dismissError() },
            card: PracticeCardActions(
                answerChanged: { value in
                    guard let attemptID = learning.practiceAttempt?.attemptId else { return }
                    memory.keepDraftLatex(value.latex, forQuestion: attemptID)
                },
                submit: { value in submit(.latex(value.latex)) },
                askForHint: { run(.hint) { await learning.askForPracticeHint() } },
                dontKnow: { submit(.dontKnow) },
                next: { run(.next) { await learning.nextPractice(skillID: memory.chosenSkillID) } },
                selectChoice: { choiceID in
                    selectedChoiceID = choiceID
                    if let attemptID = learning.practiceAttempt?.attemptId { memory.keepSelectedChoice(choiceID, forQuestion: attemptID) }
                },
                submitChoice: { choiceID in submit(.choice(choiceID: choiceID)) }
            )
        )
    }

    private var isCoveredByFlow: Bool { learning.presentedFlow != nil }

    /// The maths field (a web view) keeps the keyboard under the overlay unless it's taken away.
    private func giveUpTheKeyboard() {
        guard let window = NSApp.keyWindow, window.firstResponder is NSView else { return }
        window.makeFirstResponder(nil)
    }

    private func practise(skillID: String?) {
        memory.chosenSkillID = skillID
        learning.dismissError()
        run(.next) { await learning.nextPractice(skillID: skillID) }
    }

    private func submit(_ answer: LearnerAnswer) {
        guard let attempt = learning.practiceAttempt, pendingAction == nil else { return }
        let timeTakenMilliseconds = Int(Date().timeIntervalSince(questionShownAt) * 1000)
        memory.noteCheckSent(forQuestion: attempt.attemptId)
        run(.submit) {
            await learning.submitPractice(answer, timeTakenMilliseconds: timeTakenMilliseconds)
            if learning.practiceAttempt?.attemptId == attempt.attemptId, learning.practiceAttempt?.finished == true {
                memory.forgetDraft(forQuestion: attempt.attemptId)
            }
        }
    }

    private func run(_ action: PracticePendingAction, _ work: @escaping () async -> Void) {
        guard pendingAction == nil else { return }
        pendingAction = action
        Task {
            await work()
            pendingAction = nil
        }
    }

    private func attemptDidChange(to attemptID: String?) {
        questionShownAt = Date()
        selectedChoiceID = attemptID.flatMap { memory.selectedChoice(forQuestion: $0) }
    }

    /// A Map skill's "practise": a question on that skill, once per request.
    private func handle(_ request: LearningWindowRequest?) {
        guard let request, case .practice(let skillID) = request.screen, memory.takeWindowRequest(request.id) else { return }
        // No skill: the request only asked for this screen.
        guard let skillID else { return }
        // Already answering a question on it: keep that one rather than throw it away.
        if let attempt = learning.practiceAttempt, attempt.skill.skillId == skillID, !attempt.finished {
            memory.chosenSkillID = skillID
            return
        }
        if pendingAction == nil {
            practise(skillID: skillID)
        } else {
            waitingRequestSkillID = skillID
        }
    }
}

// MARK: - State

/// A skill as the practice list shows it.
struct PracticeSkillSummary: Identifiable, Equatable {
    var skillID: String
    var name: String
    var grade: Int
    var gradeLabel: String
    var clusterName: String?
    var status: LearnerSkillStatus?
    /// How sure Cognify is that the student knows it.
    var probability: Double?
    var itemCount: Int
    var id: String { skillID }
}

/// Which skills the list shows.
enum PracticeSkillFilter: String, CaseIterable, Identifiable {
    case ready
    case learning
    case gaps
    case known
    case all

    var id: String { rawValue }

    var title: String {
        switch self {
        case .ready: "Ready to learn"
        case .learning: "Learning"
        case .gaps: "Gaps"
        case .known: "Known"
        case .all: "All"
        }
    }

    func includes(_ skill: PracticeSkillSummary) -> Bool {
        switch self {
        case .ready: skill.status == .ready
        case .learning: skill.status == .learning || skill.status == .due
        case .gaps: skill.status == .unknown
        case .known: skill.status == .known || skill.status == .mastered
        case .all: true
        }
    }
}

struct PracticeScreenState {
    enum Availability: Equatable {
        /// The bridge hasn't answered yet.
        case connecting
        case graphNotReady(message: String)
        case needsRoute
        case notBuilt
        case ready
    }

    var availability: Availability
    var attempt: LearningAttempt?
    var feedback: AnswerFeedback?
    var skillChange: SkillStateChange?
    var draftLatex = ""
    var selectedChoiceID: String?
    var pendingAction: PracticePendingAction?
    /// Why the last practice_next had nothing.
    var emptyReply: PracticeNextReply?
    var nextBestSkill: PracticeSkillSummary?
    var dueReviewCount = 0
    var reviewsNotBuilt = false
    var skills: [PracticeSkillSummary] = []
    var filter: PracticeSkillFilter = .all
    var showsAllSkills = false
    var errorMessage: String?
    /// Answers sent for the question on screen (PracticeSessionMemory): tells two checks with the same result apart.
    var checksSent: Int?
    /// The question on screen ended with a bridge restart (not-found): offer a new one.
    var attemptExpired = false
    var isSampleData = false
    /// Snapshots: the mastery number drawn at its new value.
    var animatesMasteryChange = true
    /// Snapshots: the answer field as its flat stand-in.
    var drawsAnswerFieldAsStandIn = false

    static let rowsBeforeShowAll = 8

    /// The student can leave the question on screen ("Choose another skill",
    /// "Get a new question") only while nothing is on its way: a check's
    /// grade or the next question landing afterwards would bring it back.
    var allowsLeavingTheQuestion: Bool { pendingAction == nil }

    var filteredSkills: [PracticeSkillSummary] { skills.filter(filter.includes) }
    var shownSkills: [PracticeSkillSummary] {
        showsAllSkills ? filteredSkills : Array(filteredSkills.prefix(Self.rowsBeforeShowAll))
    }

    func count(for filter: PracticeSkillFilter) -> Int { skills.filter(filter.includes).count }

    /// The page as the controller has it.
    static func make(
        learning: LearningController,
        filter: PracticeSkillFilter?,
        showsAllSkills: Bool,
        pendingAction: PracticePendingAction?,
        draftLatex: String,
        selectedChoiceID: String?,
        checksSent: Int? = nil
    ) -> PracticeScreenState {
        let skills = skillSummaries(graph: learning.graph, learner: learning.learner)
        let error = learning.errorNotice(during: [.practice])
        var state = PracticeScreenState(
            availability: availability(of: learning),
            attempt: learning.practiceAttempt,
            feedback: learning.practiceFeedback,
            skillChange: learning.practiceSkillChange,
            draftLatex: draftLatex,
            selectedChoiceID: selectedChoiceID,
            pendingAction: pendingAction,
            emptyReply: learning.practiceEmpty,
            nextBestSkill: nextBestSkill(learner: learning.learner, skills: skills),
            dueReviewCount: learning.today?.dueReviews.count ?? learning.learner?.skills.filter(\.isDue).count ?? 0,
            reviewsNotBuilt: !learning.isBuilt(.review),
            skills: skills,
            showsAllSkills: showsAllSkills,
            errorMessage: error?.message,
            checksSent: checksSent,
            attemptExpired: error?.code == .notFound,
            isSampleData: learning.isShowingSampleData
        )
        state.filter = filter ?? defaultFilter(for: state)
        return state
    }

    /// A sample page (the window snapshots' default): placed, as Practice opens (no question on screen yet).
    static var sample: PracticeScreenState {
        var state = make(learning: .sample(.placed), filter: nil, showsAllSkills: false, pendingAction: nil, draftLatex: "", selectedChoiceID: nil)
        state.attempt = nil
        return state
    }

    private static func availability(of learning: LearningController) -> Availability {
        guard let graphStatus = learning.graphStatus else { return .connecting }
        guard graphStatus.isReady else {
            return .graphNotReady(message: graphStatus.message ?? "Cognify's maths map isn't ready yet.")
        }
        guard let learner = learning.learner else {
            return learning.isBuilt(.learner) ? .connecting : .notBuilt
        }
        guard learner.student != nil else { return .needsRoute }
        return learning.isBuilt(.practice) ? .ready : .notBuilt
    }

    /// Every skill of the graph with the student's status; only the route's when the student has one.
    static func skillSummaries(graph: LearningGraphView?, learner: LearnerState?) -> [PracticeSkillSummary] {
        guard let graph else { return [] }
        let statesByID = Dictionary((learner?.skills ?? []).map { ($0.skillId, $0) }, uniquingKeysWith: { first, _ in first })
        let isScoped = !statesByID.isEmpty
        return graph.skills
            .filter { !$0.isStub }
            .compactMap { skill -> PracticeSkillSummary? in
                let skillState = statesByID[skill.skillId]
                if isScoped, skillState?.inScope != true { return nil }
                return PracticeSkillSummary(
                    skillID: skill.skillId,
                    name: skill.name,
                    grade: skill.grade,
                    gradeLabel: skill.gradeLabel,
                    clusterName: graph.cluster(withID: skill.clusterId)?.name,
                    status: skillState?.status,
                    probability: skillState?.probability,
                    itemCount: skill.itemCount
                )
            }
            .sorted { ($0.grade, $0.name) < ($1.grade, $1.name) }
    }

    /// The bridge's best next skill toward the goals, else the first ready one.
    private static func nextBestSkill(learner: LearnerState?, skills: [PracticeSkillSummary]) -> PracticeSkillSummary? {
        guard let learner else { return nil }
        for skillID in learner.nextSkillIds + learner.readySkillIds {
            if let skill = skills.first(where: { $0.skillID == skillID }), skill.itemCount > 0 { return skill }
        }
        return nil
    }

    /// The first group with something in it: ready skills, then those under way, then gaps.
    private static func defaultFilter(for state: PracticeScreenState) -> PracticeSkillFilter {
        [.ready, .learning, .gaps].first { state.count(for: $0) > 0 } ?? .all
    }
}

struct PracticeScreenActions {
    /// Practise a skill; nil lets the bridge pick.
    var practise: (String?) -> Void = { _ in }
    var setFilter: (PracticeSkillFilter) -> Void = { _ in }
    var toggleShowsAllSkills: () -> Void = {}
    var startReviews: () -> Void = {}
    var setUpRoute: () -> Void = {}
    var chooseAnotherSkill: () -> Void = {}
    var getNewQuestion: () -> Void = {}
    var dismissError: () -> Void = {}
    var card = PracticeCardActions()
}

// MARK: - Content

/// Practice's page as a pure view (what the snapshots draw).
struct PracticeScreenContent: View {
    var state: PracticeScreenState = .sample
    var actions = PracticeScreenActions()
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(alignment: .leading, spacing: FullWindowScreenMetrics.sectionSpacing) {
            FullWindowScreenHeader(
                overline: "Free practice",
                title: "Practice",
                subtitle: "Questions at your level, your working in a maths field, hints a step at a time, and grading that checks the maths. Every answer moves your map."
            )
            if let errorMessage = state.errorMessage {
                LearningErrorBanner(
                    message: state.attemptExpired ? "That question ended when Cognify's helper restarted." : errorMessage,
                    actionTitle: state.attemptExpired && state.allowsLeavingTheQuestion ? "Get a new question" : nil,
                    action: state.attemptExpired && state.allowsLeavingTheQuestion ? actions.getNewQuestion : nil,
                    onDismiss: actions.dismissError
                )
            }
            switch state.availability {
            case .connecting:
                LearningStatusCard(systemImageName: "bolt.horizontal", title: "Getting practice ready", message: "Cognify's helper is starting.", showsProgress: true, fixedTime: fixedTime)
            case .graphNotReady(let message):
                LearningStatusCard(systemImageName: "hammer", title: "Practice opens once the maths map is ready", message: message)
            case .needsRoute:
                LearningStatusCard(
                    systemImageName: "point.topleft.down.to.point.bottomright.curvepath",
                    title: "Set up your route first",
                    message: "Practice picks questions from the maths your route needs, at your level. Choose your track, then take the placement test."
                ) {
                    Button(action: actions.setUpRoute) {
                        Label("Set up your route", systemImage: "arrow.right")
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                }
            case .notBuilt:
                LearningStatusCard(
                    systemImageName: "hammer",
                    title: "Practice isn't built yet",
                    message: "This part of Cognify is still being written. Your skills and their questions appear here once it is."
                )
            case .ready:
                readyContent
            }
            if state.isSampleData, state.availability == .ready {
                SampleDataFootnote("Example skills and questions. Yours come from your map once you've taken the placement test.")
            }
        }
    }

    @ViewBuilder
    private var readyContent: some View {
        if let attempt = state.attempt {
            VStack(alignment: .leading, spacing: 12) {
                PracticeCardView(
                    state: cardState(for: attempt),
                    actions: actions.card,
                    drawsAnswerFieldAsStandIn: state.drawsAnswerFieldAsStandIn,
                    standInIsFocused: state.drawsAnswerFieldAsStandIn && !attempt.finished,
                    fixedTime: fixedTime
                )
                HStack(spacing: 10) {
                    Button("Choose another skill", action: actions.chooseAnotherSkill)
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                        .disabled(!state.allowsLeavingTheQuestion)
                        .help(state.allowsLeavingTheQuestion ? "Back to the list of skills" : "Cognify is still answering. This works again in a moment.")
                    if state.dueReviewCount > 0, !state.reviewsNotBuilt {
                        Button(action: actions.startReviews) {
                            Label(state.dueReviewCount == 1 ? "1 review due" : "\(state.dueReviewCount) reviews due", systemImage: "arrow.triangle.2.circlepath")
                        }
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    }
                    Spacer(minLength: 0)
                    if state.pendingAction == .next {
                        ThinkingDots(color: Palette.secondaryText, fixedTime: fixedTime)
                            .accessibilityLabel("Getting the next question")
                    }
                }
            }
        } else {
            if let emptyReply = state.emptyReply {
                PracticeMeaningPanel(meaning: .info, text: PracticeScreenContent.emptyMessage(emptyReply))
            }
            FullWindowCardRow(minimumCardWidth: 260) {
                nextBestCard
                reviewsCard
            }
        }
        skillListCard
    }

    private func cardState(for attempt: LearningAttempt) -> PracticeCardState {
        var cardState = PracticeCardState.forAttempt(
            attempt,
            feedback: state.feedback,
            skillChange: state.skillChange,
            draftLatex: state.draftLatex,
            selectedChoiceID: state.selectedChoiceID,
            isChecking: state.pendingAction == .submit,
            checksSent: state.checksSent
        )
        cardState.animatesMasteryChange = state.animatesMasteryChange
        cardState.showsSampleBadge = state.isSampleData
        return cardState
    }

    static func emptyMessage(_ reply: PracticeNextReply) -> String {
        if let message = reply.message, !message.isEmpty { return message }
        switch reply.emptyReason {
        case .noItems: return "There are no questions for this skill yet. Pick another one."
        case .nothingReady: return "Nothing's ready to practise right now. Your next session on Learn opens new skills."
        case .unknownSkill: return "Cognify's map changed and that skill isn't in it any more. Pick another one."
        case .unrecognized, nil: return "There's nothing to practise there right now."
        }
    }

    // MARK: Next best skill, reviews

    private var nextBestCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "Next best skill", isSample: state.isSampleData)
                if let skill = state.nextBestSkill {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(skill.name)
                            .font(.system(size: 17, weight: .semibold))
                            .foregroundStyle(Palette.primaryText)
                            .fixedSize(horizontal: false, vertical: true)
                        Text([skill.gradeLabel, skill.clusterName].compactMap { $0 }.joined(separator: " · "))
                            .font(CognifyDesign.Typography.meta.weight(.regular))
                            .foregroundStyle(Palette.tertiaryText)
                    }
                    Text(PracticeScreenContent.reason(for: skill))
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    Text("Cognify picks a skill that's ready for you: its foundations are in place.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                HStack(spacing: 8) {
                    Button {
                        actions.practise(state.nextBestSkill?.skillID)
                    } label: {
                        Label(state.nextBestSkill == nil ? "Pick one for me" : "Practise it", systemImage: "arrow.right")
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                    .disabled(state.pendingAction != nil)
                    if state.pendingAction == .next {
                        ThinkingDots(color: Palette.secondaryText, fixedTime: fixedTime)
                            .accessibilityLabel("Getting a question")
                    }
                }
            }
            .fillsCardHeight()
        }
    }

    static func reason(for skill: PracticeSkillSummary) -> String {
        switch skill.status {
        case .ready: "Ready to learn: you have what it rests on, and it moves you toward your goals."
        case .learning: "You've started it. A few more right on your own and it's mastered."
        case .due: "It's due for review, so it's a good one to keep fresh."
        case .unknown: "One of your gaps, and its foundations are in place."
        case .known, .mastered: "You know this one. Practice keeps it sharp."
        case .uncertain, .unrecognized, nil: "Practising it shows Cognify where you are with it."
        }
    }

    private var reviewsCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: "Due reviews", isSample: state.isSampleData)
                HeroMetric(state.dueReviewCount, unit: "due", caption: state.dueReviewCount == 0 ? "Nothing to review right now" : "Mastered skills, due a quick check")
                Spacer(minLength: 0)
                if state.reviewsNotBuilt {
                    Text("Reviews aren't built in this version yet.")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.tertiaryText)
                } else {
                    Button(action: actions.startReviews) {
                        Label("Start reviews", systemImage: "arrow.triangle.2.circlepath")
                    }
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    .disabled(state.dueReviewCount == 0)
                }
            }
            .fillsCardHeight()
        }
    }

    // MARK: Skill list

    private var skillListCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Pick a skill", isSample: state.isSampleData)
                TrackSetupWrappingLayout(spacing: 6) {
                    ForEach(PracticeSkillFilter.allCases) { filter in
                        PracticeFilterChip(
                            title: filter.title,
                            count: state.count(for: filter),
                            isSelected: state.filter == filter,
                            select: { actions.setFilter(filter) }
                        )
                    }
                }
                if state.shownSkills.isEmpty {
                    Text(state.skills.isEmpty ? "Your skills show here once the map has them." : "No skills here right now.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(state.shownSkills) { skill in
                            PracticeSkillRow(
                                skill: skill,
                                isPractising: state.attempt?.skill.skillId == skill.skillID,
                                isDisabled: state.pendingAction != nil,
                                practise: { actions.practise(skill.skillID) }
                            )
                            if skill.id != state.shownSkills.last?.id {
                                Rectangle().fill(Palette.hairline).frame(height: 1)
                            }
                        }
                    }
                }
                if state.filteredSkills.count > PracticeScreenState.rowsBeforeShowAll {
                    Button(state.showsAllSkills ? "Show fewer" : "Show all \(state.filteredSkills.count)", action: actions.toggleShowsAllSkills)
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                }
            }
        }
    }
}

// MARK: - Parts

/// A filter as a chip with its count.
private struct PracticeFilterChip: View {
    let title: String
    let count: Int
    let isSelected: Bool
    let select: () -> Void

    var body: some View {
        Button(action: select) {
            HStack(spacing: 5) {
                Text(title)
                Text(count.formatted())
                    .foregroundStyle(isSelected ? CognifyDesign.Palette.textOnAccent.opacity(0.7) : CognifyDesign.Palette.tertiaryText)
                    .monospacedDigit()
            }
            .font(.system(size: 11.5, weight: .semibold))
            .foregroundStyle(isSelected ? CognifyDesign.Palette.textOnAccent : CognifyDesign.Palette.primaryText)
            .padding(.horizontal, 10)
            .frame(height: 24)
            .background(Capsule().fill(isSelected ? CognifyDesign.Palette.accent : Color.white.opacity(0.06)))
            .overlay(Capsule().strokeBorder(isSelected ? Color.clear : CognifyDesign.Palette.hairline, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .pointingHandCursorOnHover()
        .accessibilityLabel("\(title), \(count)")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// A skill in the list: its status dot, name, class and topic, how sure
/// Cognify is that they know it, and Practise.
private struct PracticeSkillRow: View {
    let skill: PracticeSkillSummary
    let isPractising: Bool
    let isDisabled: Bool
    let practise: () -> Void

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        HStack(spacing: 12) {
            Circle()
                .fill(skill.status.map(PracticeSkillStatusPresentation.color(for:)) ?? Palette.tertiaryText)
                .frame(width: 8, height: 8)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(skill.name)
                    .font(CognifyDesign.Typography.body.weight(.semibold))
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(1)
                Text([skill.gradeLabel, skill.clusterName, skill.status.map(PracticeSkillStatusPresentation.words(for:))].compactMap { $0 }.joined(separator: " · "))
                    .font(CognifyDesign.Typography.meta.weight(.regular))
                    .foregroundStyle(Palette.tertiaryText)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            if let probability = skill.probability {
                Text(PracticeCardText.percent(probability))
                    .font(CognifyDesign.Typography.metric(size: 13))
                    .foregroundStyle(Palette.secondaryText)
                    .help("How sure Cognify is that you know it")
            }
            if isPractising {
                Text("On screen")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(Palette.accent)
                    .frame(minWidth: 70)
            } else {
                Button("Practise", action: practise)
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    .disabled(skill.itemCount == 0 || isDisabled)
                    .help(skill.itemCount == 0 ? "No questions for this skill yet" : "Practise \(skill.name)")
            }
        }
        .padding(.vertical, 9)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(skill.name), \(skill.gradeLabel)\(skill.status.map { ", \(PracticeSkillStatusPresentation.words(for: $0))" } ?? "")")
    }
}
