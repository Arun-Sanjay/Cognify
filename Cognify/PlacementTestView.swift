//
//  PlacementTestView.swift
//  Cognify
//
//  The placement test (plan §6.2, Phase 4; docs/learning-protocol.md
//  decision 5): one question at a time on the practice card in its
//  placement mode, with no hints and no right or wrong. After each answer
//  the bridge says "Got it." and gives the next question; "Question 7 of
//  about 30" and a calm progress line show how far along it is. The
//  held-out question looks like any other.
//
//  "I don't know" is a full-size button, because a guess would make the
//  starting point less accurate. Pause (Esc) ends the sitting: every answer
//  sent is already saved by the bridge, and one being typed is kept in
//  PracticeSessionMemory, so it's back on the field when the student
//  carries on ("Carry on where you left off").
//
//  Typed maths goes through the maths field (MathLive, drawn by its page);
//  a question with choices draws its choices on the card, and keys 1–4 pick
//  one (nothing else on this screen takes typing).
//

import SwiftUI

// MARK: - The View

struct PlacementTestView: View {
    let learning: LearningController

    @State private var selectedChoiceID: String?
    @State private var isSending = false
    @State private var isPausing = false
    /// Esc while an answer was on its way: pause once it's saved.
    @State private var pausesAfterSending = false
    @State private var showsAcknowledgement = false
    /// Counts answers, so an older "Got it." timer can't hide a newer one.
    @State private var acknowledgementNumber = 0
    /// An answer the bridge couldn't read (nothing was recorded): said on the card.
    @State private var problemMessage: String?
    @State private var questionShownAt = Date()
    @State private var isConfirmingStartAgain = false

    /// The student's own (emptied once the student changes: erased, then enrolled again).
    private var memory: PracticeSessionMemory { PracticeSessionMemory.shared.forStudent(learning.student?.studentId) }

    var body: some View {
        PlacementTestContent(state: state, actions: actions)
            .onAppear { questionDidChange() }
            .onChange(of: currentQuestionKey) { _, _ in questionDidChange() }
            .confirmationDialog(
                "Start the placement test again?",
                isPresented: $isConfirmingStartAgain,
                titleVisibility: .visible
            ) {
                Button("Start again", role: .destructive) {
                    Task { await learning.startPlacement(abandoningCurrent: true) }
                }
                Button("Carry on instead", role: .cancel) {}
            } message: {
                Text("The answers you've given in this test are set aside, and a new test starts from the first question.")
            }
    }

    private var currentQuestion: PlacementQuestionView? {
        guard let placement = learning.placement, placement.status == .inProgress else { return nil }
        return placement.question
    }

    private var currentQuestionKey: String? {
        currentQuestion.map { "placement/\($0.item.itemId)" }
    }

    private var state: PlacementTestState {
        let questionKey = currentQuestionKey
        return PlacementTestState(
            placement: learning.placement,
            latestPlacement: learning.learner?.latestPlacement,
            routeName: learning.student?.routeName,
            acknowledgement: showsAcknowledgement ? (learning.placementAcknowledgement ?? "Got it.") : nil,
            draftLatex: questionKey.map { memory.draftLatex(forQuestion: $0) } ?? "",
            selectedChoiceID: selectedChoiceID,
            isSending: isSending,
            isBusy: isPausing || (learning.isLoading(.placement) && !isSending),
            isNotBuilt: !learning.isBuilt(.placement),
            problemMessage: problemMessage,
            errorMessage: learning.errorNotice(during: [.placement])?.message,
            isSampleData: learning.isShowingSampleData
        )
    }

    private var actions: PlacementTestActions {
        PlacementTestActions(
            answerChanged: { value in
                guard let questionKey = currentQuestionKey else { return }
                memory.keepDraftLatex(value.latex, forQuestion: questionKey)
                if problemMessage != nil { problemMessage = nil }
            },
            submitLatex: { value in send(.latex(value.latex)) },
            selectChoice: { choiceID in
                selectedChoiceID = choiceID
                if let questionKey = currentQuestionKey { memory.keepSelectedChoice(choiceID, forQuestion: questionKey) }
            },
            submitChoice: { choiceID in send(.choice(choiceID: choiceID)) },
            dontKnow: { send(.dontKnow) },
            pause: { Task { await pause() } },
            carryOn: { Task { await learning.resumePlacement() } },
            startAgain: { isConfirmingStartAgain = true },
            startFirst: { Task { await learning.startPlacement(abandoningCurrent: false) } },
            showResult: { placementID in learning.present(.placementResult(placementID: placementID)) },
            close: { learning.dismissFlow() },
            dismissError: { learning.dismissError() }
        )
    }

    /// A new question on screen: its clock starts, and a choice picked before a pause comes back.
    private func questionDidChange() {
        questionShownAt = Date()
        selectedChoiceID = currentQuestionKey.flatMap { memory.selectedChoice(forQuestion: $0) }
        problemMessage = nil
    }

    private func send(_ answer: LearnerAnswer) {
        guard !isSending, let questionKey = currentQuestionKey, let placement = learning.placement else { return }
        let answeredBefore = placement.answeredCount
        let timeTakenMilliseconds = Int(Date().timeIntervalSince(questionShownAt) * 1000)
        isSending = true
        problemMessage = nil
        learning.dismissError()
        Task {
            await learning.answerPlacement(answer, timeTakenMilliseconds: timeTakenMilliseconds)
            isSending = false
            let wasSaved = (learning.placement?.answeredCount ?? answeredBefore) > answeredBefore || learning.placementResult?.placementId == placement.placementId
            if wasSaved {
                memory.forgetDraft(forQuestion: questionKey)
                acknowledge()
            } else if let error = learning.errorNotice(during: [.placement]) {
                switch error.code {
                case .invalidRequest:
                    // The bridge couldn't read the maths: nothing was recorded; the student fixes it.
                    problemMessage = error.message
                    learning.dismissError()
                case .conflict, .notFound:
                    // The question on screen isn't the bridge's any more (it restarted): ask it for its own.
                    learning.dismissError()
                    await learning.resumePlacement()
                default:
                    break
                }
            }
            if pausesAfterSending {
                pausesAfterSending = false
                await pause()
            }
        }
    }

    /// "Got it." for a moment under the next question: no right or wrong.
    private func acknowledge() {
        acknowledgementNumber += 1
        let number = acknowledgementNumber
        showsAcknowledgement = true
        Task {
            try? await Task.sleep(for: .seconds(2.2))
            if acknowledgementNumber == number { showsAcknowledgement = false }
        }
    }

    /// Ends the sitting. The answers are the bridge's already, so leaving can't lose
    /// any: even if the pause itself fails, the flow closes.
    private func pause() async {
        if isSending {
            pausesAfterSending = true
            return
        }
        guard let placement = learning.placement, placement.status == .inProgress else {
            learning.dismissFlow()
            return
        }
        isPausing = true
        await learning.pausePlacement()
        isPausing = false
        if learning.presentedFlow == .placement {
            learning.dismissError()
            learning.dismissFlow()
        }
    }
}

// MARK: - State

struct PlacementTestState {
    var placement: PlacementState?
    /// learner_get's latest placement, for "carry on" when no sitting is open.
    var latestPlacement: PlacementOverview?
    var routeName: String?
    /// "Got it.", for a moment after an answer.
    var acknowledgement: String?
    var draftLatex = ""
    var selectedChoiceID: String?
    var isSending = false
    /// Starting, carrying on or pausing.
    var isBusy = false
    var isNotBuilt = false
    var problemMessage: String?
    var errorMessage: String?
    var isSampleData = false

    /// What the screen is showing.
    enum Phase: Equatable {
        case question(PlacementQuestionView)
        /// The test ended; the result is on its way (or one click away).
        case finished(placementID: String)
        /// A test is in progress with no sitting open: carry on.
        case paused(answeredCount: Int, aboutTotal: Int)
        /// No test yet (or the last was set aside).
        case notStarted
        case notBuilt
    }

    var phase: Phase {
        if let placement {
            switch placement.status {
            case .inProgress:
                if let question = placement.question { return .question(question) }
                return .paused(answeredCount: placement.answeredCount, aboutTotal: placement.aboutTotal)
            case .paused:
                return .paused(answeredCount: placement.answeredCount, aboutTotal: placement.aboutTotal)
            case .finished:
                return .finished(placementID: placement.placementId)
            case .abandoned, .unrecognized:
                break
            }
        }
        if isNotBuilt { return .notBuilt }
        if let latestPlacement, latestPlacement.status == .inProgress {
            return .paused(answeredCount: latestPlacement.answeredCount, aboutTotal: latestPlacement.aboutTotal)
        }
        return .notStarted
    }

    var title: String {
        switch phase {
        case .question(let question):
            "Question \(question.questionNumber) of about \(placement?.aboutTotal ?? 30)"
        case .finished: "That's the test done"
        case .paused: "Carry on where you left off"
        case .notStarted, .notBuilt: "Placement test"
        }
    }

    /// How far along: answers given out of the test's question limit.
    var progress: Double {
        guard let placement, placement.aboutTotal > 0 else { return 0 }
        return min(Double(placement.answeredCount) / Double(placement.aboutTotal), 1)
    }
}

struct PlacementTestActions {
    var answerChanged: (MathAnswerValue) -> Void = { _ in }
    var submitLatex: (MathAnswerValue) -> Void = { _ in }
    var selectChoice: (String) -> Void = { _ in }
    var submitChoice: (String) -> Void = { _ in }
    var dontKnow: () -> Void = {}
    var pause: () -> Void = {}
    var carryOn: () -> Void = {}
    var startAgain: () -> Void = {}
    var startFirst: () -> Void = {}
    var showResult: (String) -> Void = { _ in }
    var close: () -> Void = {}
    var dismissError: () -> Void = {}
}

// MARK: - Content

/// The placement test as a pure view (the snapshots draw it with `scrolls: false`
/// and the answer field as its flat stand-in).
struct PlacementTestContent: View {
    let state: PlacementTestState
    var actions = PlacementTestActions()
    var scrolls = true
    var drawsAnswerFieldAsStandIn = false
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        LearningFlowScaffold(
            overline: overline,
            title: state.title,
            subtitle: subtitle,
            showsSampleBadge: state.isSampleData,
            scrolls: scrolls
        ) {
            topBarButton
        } content: {
            VStack(alignment: .leading, spacing: LearningFlowMetrics.sectionSpacing) {
                if let errorMessage = state.errorMessage {
                    LearningErrorBanner(message: errorMessage, onDismiss: actions.dismissError)
                }
                switch state.phase {
                case .question(let question):
                    questionContent(question)
                case .finished(let placementID):
                    LearningStatusCard(
                        systemImageName: "flag.checkered",
                        title: "Working out where your foundations break",
                        message: "Thanks: that's every question. Your result shows in a moment.",
                        showsProgress: true,
                        fixedTime: fixedTime
                    ) {
                        Button("See your result") { actions.showResult(placementID) }
                            .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                    }
                case .paused(let answeredCount, let aboutTotal):
                    pausedCard(answeredCount: answeredCount, aboutTotal: aboutTotal)
                case .notStarted:
                    LearningStatusCard(
                        systemImageName: "flag",
                        title: "Ready when you are",
                        message: "About 20–30 questions, 15–25 minutes, with no marks. Pause any time with Esc."
                    ) {
                        Button("Start the placement test", action: actions.startFirst)
                            .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                            .keyboardShortcut(.defaultAction)
                            .disabled(state.isBusy)
                    }
                case .notBuilt:
                    LearningStatusCard(
                        systemImageName: "hammer",
                        title: "The placement test isn't built yet",
                        message: "This part of Cognify is still being written. Your route is kept, and the test starts here once it's ready."
                    )
                }
            }
        }
    }

    private var overline: String {
        guard let routeName = state.routeName else { return "Placement test" }
        return "Placement test · \(routeName)"
    }

    private var subtitle: String? {
        guard case .question = state.phase, let placement = state.placement else { return nil }
        let answered = placement.answeredCount == 1 ? "1 answered" : "\(placement.answeredCount) answered"
        return "\(answered) · saved as you go"
    }

    @ViewBuilder
    private var topBarButton: some View {
        switch state.phase {
        case .question:
            LearningFlowExitButton(title: "Pause", systemImageName: "pause.fill", hint: "Pauses the test. Your answers are saved; carry on any time", action: actions.pause)
                .disabled(state.isBusy)
        default:
            LearningFlowExitButton(title: "Not now", hint: "Closes the test. Your answers are saved", action: actions.close)
        }
    }

    private func questionContent(_ question: PlacementQuestionView) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            PlacementProgressLine(progress: state.progress, answeredCount: state.placement?.answeredCount ?? 0, aboutTotal: state.placement?.aboutTotal ?? 30)
            PracticeCardView(
                state: cardState(for: question),
                actions: PracticeCardActions(
                    answerChanged: actions.answerChanged,
                    submit: actions.submitLatex,
                    dontKnow: actions.dontKnow,
                    selectChoice: actions.selectChoice,
                    submitChoice: actions.submitChoice
                ),
                drawsAnswerFieldAsStandIn: drawsAnswerFieldAsStandIn,
                standInIsFocused: drawsAnswerFieldAsStandIn,
                fixedTime: fixedTime
            )
            Text("No marks: this only finds where to start. Esc pauses, and you carry on from this question.")
                .font(CognifyDesign.Typography.meta.weight(.regular))
                .foregroundStyle(Palette.tertiaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func cardState(for question: PlacementQuestionView) -> PracticeCardState {
        var cardState = PracticeCardState.forPlacementQuestion(
            question,
            draftLatex: state.draftLatex,
            selectedChoiceID: state.selectedChoiceID,
            isSending: state.isSending,
            acknowledgement: state.acknowledgement,
            problemMessage: state.problemMessage
        )
        cardState.showsSampleBadge = state.isSampleData
        return cardState
    }

    private func pausedCard(answeredCount: Int, aboutTotal: Int) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 14) {
                CardTitleLine(title: "Paused", systemImageName: "pause.circle")
                Text(answeredCount == 0 ? "You haven't answered any questions yet." : "You've answered \(answeredCount) of about \(aboutTotal). Every answer is saved.")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                PlacementProgressLine(progress: aboutTotal > 0 ? min(Double(answeredCount) / Double(aboutTotal), 1) : 0, answeredCount: answeredCount, aboutTotal: aboutTotal)
                Text("You'll carry on from the question you were on: up to about \(remainingMinutes(answeredCount: answeredCount, aboutTotal: aboutTotal)) more minutes, and it may stop sooner.")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 10) {
                    Button(action: actions.carryOn) {
                        Label(state.isBusy ? "Opening…" : "Carry on", systemImage: "play.fill")
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                    .keyboardShortcut(.defaultAction)
                    .disabled(state.isBusy || state.isNotBuilt)
                    Button("Start again", action: actions.startAgain)
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                        .disabled(state.isBusy || state.isNotBuilt)
                        .help("Sets this test aside and starts a new one")
                }
                if state.isNotBuilt {
                    Text("Carrying on isn't built in this version of Cognify yet.")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(Palette.tertiaryText)
                }
            }
        }
    }
}

extension PlacementTestContent {
    /// 20–30 questions take 15–25 minutes, so about 0.8 of a minute each.
    fileprivate func remainingMinutes(answeredCount: Int, aboutTotal: Int) -> Int {
        max(2, Int((Double(max(aboutTotal - answeredCount, 0)) * 0.8).rounded()))
    }
}

/// A thin Violet line for how far along the test is: calm, no ticks, no percentage.
struct PlacementProgressLine: View {
    let progress: Double
    let answeredCount: Int
    let aboutTotal: Int

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.07))
                Capsule()
                    .fill(CognifyDesign.Palette.accent.opacity(0.75))
                    .frame(width: max(progress > 0 ? 6 : 0, geometry.size.width * progress))
            }
        }
        .frame(height: 4)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.45), value: progress)
        .accessibilityElement()
        .accessibilityLabel("Progress")
        .accessibilityValue("\(answeredCount) of about \(aboutTotal) answered")
    }
}
