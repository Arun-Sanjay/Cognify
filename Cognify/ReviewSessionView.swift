//
//  ReviewSessionView.swift
//  Cognify
//
//  A review session (plan §5 rule 14, Phase 6; docs/learning-protocol.md
//  decision 8): the skills whose FSRS card is due, one fresh question each,
//  on the same practice card in its review mode, then a summary. It's a
//  short queue ("Review 2 of 4"), most overdue first (the bridge's order).
//
//  The bridge rates each review from how it went (wrong Again, with hints
//  Hard, right Good, right and quick Easy) and says when it's next due; the
//  card says it in words. A hint is fine, and the card says what it costs
//  (the skill comes back sooner). Done (Esc) ends the session at any point:
//  every review answered is already recorded.
//

import SwiftUI

// MARK: - The View

struct ReviewSessionView: View {
    let learning: LearningController

    @State private var selectedChoiceID: String?
    @State private var pendingAction: PracticePendingAction?
    @State private var hasAskedForFirstReview = false
    /// The session's first review_next failed: nothing is known about what's due.
    @State private var firstReviewFailed = false
    @State private var questionShownAt = Date()

    /// The student's own (emptied once the student changes: erased, then enrolled again).
    private var memory: PracticeSessionMemory { PracticeSessionMemory.shared.forStudent(learning.student?.studentId) }

    var body: some View {
        ReviewSessionContent(state: state, actions: actions)
            .task {
                // A new session: last session's results go, and the first review is fetched.
                memory.reviewSessionResults = []
                if learning.reviewAttempt == nil || learning.reviewAttempt?.finished == true {
                    // An older review error isn't this session's: only this fetch's own failure counts.
                    if learning.errorNotice(during: [.review]) != nil { learning.dismissError() }
                    await fetchFirstReview()
                }
                hasAskedForFirstReview = true
            }
            .onChange(of: learning.reviewAttempt?.attemptId) { _, attemptID in
                questionShownAt = Date()
                selectedChoiceID = attemptID.flatMap { memory.selectedChoice(forQuestion: $0) }
                if attemptID != nil { firstReviewFailed = false }
            }
    }

    private var state: ReviewSessionState {
        ReviewSessionState(
            attempt: learning.reviewAttempt,
            feedback: learning.reviewFeedback,
            rating: learning.reviewRating,
            dueCount: learning.reviewDueCount,
            nextDueAt: learning.reviewNextDueAt,
            results: memory.reviewSessionResults,
            draftLatex: learning.reviewAttempt.map { memory.draftLatex(forQuestion: $0.attemptId) } ?? "",
            selectedChoiceID: selectedChoiceID,
            checksSent: learning.reviewAttempt.map { memory.checksSent(forQuestion: $0.attemptId) },
            pendingAction: pendingAction,
            hasLoaded: hasAskedForFirstReview && !learning.isLoading(.review),
            firstReviewFailed: firstReviewFailed,
            isNotBuilt: !learning.isBuilt(.review),
            errorMessage: learning.errorNotice(during: [.review])?.message,
            isSampleData: learning.isShowingSampleData
        )
    }

    private var actions: ReviewSessionActions {
        ReviewSessionActions(
            card: PracticeCardActions(
                answerChanged: { value in
                    guard let attemptID = learning.reviewAttempt?.attemptId else { return }
                    memory.keepDraftLatex(value.latex, forQuestion: attemptID)
                },
                submit: { value in submit(.latex(value.latex)) },
                askForHint: {
                    run(.hint) { await learning.askForReviewHint() }
                },
                dontKnow: { submit(.dontKnow) },
                next: { run(.next) { await fetchNextReview() } },
                selectChoice: { choiceID in
                    selectedChoiceID = choiceID
                    if let attemptID = learning.reviewAttempt?.attemptId { memory.keepSelectedChoice(choiceID, forQuestion: attemptID) }
                },
                submitChoice: { choiceID in submit(.choice(choiceID: choiceID)) }
            ),
            finish: {
                memory.reviewSessionResults = []
                learning.endReviews()
            },
            dismissError: { learning.dismissError() },
            getNewReview: {
                learning.dismissError()
                run(.next) { await fetchNextReview() }
            },
            retryFirstReview: {
                learning.dismissError()
                run(.next) { await fetchFirstReview() }
            }
        )
    }

    private func fetchNextReview() async {
        await learning.nextReview()
    }

    /// The session's first fetch. If it fails, the screen says the reviews
    /// didn't load (not "nothing to review", which would contradict Today's count).
    private func fetchFirstReview() async {
        await fetchNextReview()
        firstReviewFailed = learning.reviewAttempt == nil && learning.errorNotice(during: [.review]) != nil
    }

    private func submit(_ answer: LearnerAnswer) {
        guard let attempt = learning.reviewAttempt, pendingAction == nil else { return }
        let timeTakenMilliseconds = Int(Date().timeIntervalSince(questionShownAt) * 1000)
        memory.noteCheckSent(forQuestion: attempt.attemptId)
        run(.submit) {
            await learning.submitReview(answer, timeTakenMilliseconds: timeTakenMilliseconds)
            guard let updatedAttempt = learning.reviewAttempt, updatedAttempt.attemptId == attempt.attemptId, updatedAttempt.finished else { return }
            memory.forgetDraft(forQuestion: attempt.attemptId)
            if !memory.reviewSessionResults.contains(where: { $0.attemptID == attempt.attemptId }) {
                memory.reviewSessionResults.append(ReviewSessionResult(
                    attemptID: attempt.attemptId,
                    skillName: attempt.skill.name,
                    gradeLabel: attempt.skill.gradeLabel,
                    verdict: learning.reviewFeedback?.verdict ?? .unrecognized,
                    rating: learning.reviewRating,
                    usedHints: !updatedAttempt.hintsGiven.isEmpty
                ))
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
}

/// What a practice or review screen is waiting on (one at a time).
enum PracticePendingAction: Equatable {
    case next
    case submit
    case hint
}

// MARK: - State

struct ReviewSessionState {
    var attempt: LearningAttempt?
    var feedback: AnswerFeedback?
    var rating: ReviewRating?
    var dueCount = 0
    var nextDueAt: String?
    var results: [ReviewSessionResult] = []
    var draftLatex = ""
    var selectedChoiceID: String?
    /// Answers sent for the review on screen (PracticeSessionMemory): tells two checks with the same result apart.
    var checksSent: Int?
    var pendingAction: PracticePendingAction?
    /// The first review_next has come back (before that, "Finding your reviews").
    var hasLoaded = true
    /// That first review_next failed, so what's due isn't known.
    var firstReviewFailed = false
    var isNotBuilt = false
    var errorMessage: String?
    var isSampleData = false
    /// Snapshots: the mastery number drawn at its new value.
    var animatesMasteryChange = true

    enum Phase: Equatable {
        case loading
        case question
        case summary
        case nothingDue
        /// The first fetch failed: the reviews didn't load (it isn't "nothing due").
        case couldNotLoad
        case notBuilt
    }

    var phase: Phase {
        if attempt != nil { return .question }
        if isNotBuilt { return .notBuilt }
        if !hasLoaded || pendingAction == .next { return .loading }
        if results.isEmpty { return firstReviewFailed ? .couldNotLoad : .nothingDue }
        return .summary
    }

    /// "Review 2 of 4": this one's place, out of those done and those still due.
    var positionTitle: String {
        guard let attempt else { return results.isEmpty ? "Reviews" : "Reviews done" }
        let isThisOneDone = results.contains { $0.attemptID == attempt.attemptId }
        let number = isThisOneDone ? results.count : results.count + 1
        let total = max(number, results.count + max(dueCount, isThisOneDone ? 0 : 1))
        return "Review \(number) of \(total)"
    }
}

struct ReviewSessionActions {
    var card = PracticeCardActions()
    var finish: () -> Void = {}
    var dismissError: () -> Void = {}
    var getNewReview: () -> Void = {}
    /// The first fetch failed: ask again.
    var retryFirstReview: () -> Void = {}
}

// MARK: - Content

/// A review session as a pure view (the snapshots draw it with `scrolls: false`).
struct ReviewSessionContent: View {
    let state: ReviewSessionState
    var actions = ReviewSessionActions()
    var scrolls = true
    var drawsAnswerFieldAsStandIn = false
    var fixedTime: TimeInterval?

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        LearningFlowScaffold(
            overline: "Reviews",
            title: state.positionTitle,
            subtitle: state.phase == .question ? "Keeping what you've learned. Each one is saved as you go." : nil,
            showsSampleBadge: state.isSampleData,
            scrolls: scrolls
        ) {
            LearningFlowExitButton(title: "Done", hint: "Ends the reviews. The ones you've answered are saved", action: actions.finish)
        } content: {
            VStack(alignment: .leading, spacing: LearningFlowMetrics.sectionSpacing) {
                if let errorMessage = state.errorMessage {
                    if state.phase == .couldNotLoad {
                        // The card below has Try again; "Get another" would mean there was a first.
                        LearningErrorBanner(message: errorMessage, onDismiss: actions.dismissError)
                    } else {
                        LearningErrorBanner(message: errorMessage, actionTitle: "Get another", action: actions.getNewReview, onDismiss: actions.dismissError)
                    }
                }
                switch state.phase {
                case .question:
                    if let attempt = state.attempt { questionContent(attempt) }
                case .loading:
                    LearningStatusCard(systemImageName: "arrow.triangle.2.circlepath", title: "Finding your reviews", showsProgress: true, fixedTime: fixedTime)
                case .summary:
                    summaryCard
                case .nothingDue:
                    LearningStatusCard(
                        systemImageName: "checkmark.circle",
                        title: "Nothing to review right now",
                        message: nextDueSentence ?? "Skills you master come back here, a little further apart each time."
                    ) {
                        Button("Done", action: actions.finish)
                            .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                            .keyboardShortcut(.defaultAction)
                    }
                case .couldNotLoad:
                    LearningStatusCard(
                        systemImageName: "exclamationmark.arrow.triangle.2.circlepath",
                        title: "Your reviews didn't load",
                        message: "Nothing is lost: the skills that are due wait until you're back. Try again, or come back to them from Today."
                    ) {
                        HStack(spacing: 10) {
                            Button("Try again", action: actions.retryFirstReview)
                                .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
                                .keyboardShortcut(.defaultAction)
                            Button("Done", action: actions.finish)
                                .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                        }
                    }
                case .notBuilt:
                    LearningStatusCard(
                        systemImageName: "hammer",
                        title: "Reviews aren't built yet",
                        message: "This part of Cognify is still being written. Skills you master come back here for review once it is."
                    )
                }
            }
        }
    }

    private func questionContent(_ attempt: LearningAttempt) -> some View {
        var cardState = PracticeCardState.forAttempt(
            attempt,
            feedback: state.feedback,
            skillChange: nil,
            draftLatex: state.draftLatex,
            selectedChoiceID: state.selectedChoiceID,
            isChecking: state.pendingAction == .submit,
            choiceKeysEnabled: true,
            checksSent: state.checksSent
        )
        cardState.animatesMasteryChange = state.animatesMasteryChange
        cardState.showsSampleBadge = state.isSampleData
        if attempt.finished { cardState.nextButtonTitle = state.dueCount > 0 ? "Next review" : "See how it went" }
        return VStack(alignment: .leading, spacing: 14) {
            PracticeCardView(
                state: cardState,
                actions: actions.card,
                drawsAnswerFieldAsStandIn: drawsAnswerFieldAsStandIn,
                standInIsFocused: drawsAnswerFieldAsStandIn && !attempt.finished,
                fixedTime: fixedTime
            )
            if attempt.finished, let rating = state.rating {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "calendar")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Palette.info)
                        .accessibilityHidden(true)
                    Text(ReviewSessionWords.ratingSentence(rating))
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private var summaryCard: some View {
        let rightCount = state.results.filter { $0.verdict == .correct && !$0.usedHints }.count
        return CognifyCard {
            VStack(alignment: .leading, spacing: 16) {
                CardTitleLine(title: "How it went", isSample: state.isSampleData)
                HStack(alignment: .firstTextBaseline, spacing: 28) {
                    HeroMetric(state.results.count, unit: "reviewed")
                    HeroMetric(rightCount, unit: "on your own", valueColor: rightCount > 0 ? Palette.correct : Palette.primaryText)
                }
                VStack(alignment: .leading, spacing: 10) {
                    ForEach(state.results) { result in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Image(systemName: result.verdict == .correct ? CognifyMeaning.correct.symbolName : "arrow.uturn.backward.circle.fill")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(result.verdict == .correct ? Palette.correct : Palette.almost)
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(result.skillName)
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(Palette.primaryText)
                                Text(result.gradeLabel)
                                    .font(CognifyDesign.Typography.meta.weight(.regular))
                                    .foregroundStyle(Palette.tertiaryText)
                            }
                            Spacer(minLength: 8)
                            Text(ReviewSessionWords.ratingTag(result.rating, verdict: result.verdict))
                                .font(CognifyDesign.Typography.meta)
                                .foregroundStyle(Palette.secondaryText)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                if let nextDueSentence {
                    Text(nextDueSentence)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                }
                Button("Done", action: actions.finish)
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                    .keyboardShortcut(.defaultAction)
                if state.isSampleData {
                    SampleDataFootnote("Example reviews. Yours come from the skills you master.")
                }
            }
        }
    }

    private var nextDueSentence: String? {
        guard let nextDueAt = state.nextDueAt, let date = ChatTimestampFormatter.date(fromISO8601: nextDueAt) else { return nil }
        return "Next review: \(ReviewSessionWords.relativeDay(date))."
    }
}

/// Ratings and dates in words.
enum ReviewSessionWords {
    /// What the bridge's FSRS rating means for the student.
    static func ratingSentence(_ rating: ReviewRating) -> String {
        switch rating {
        case .again: "This one needs another look, so it comes back soon."
        case .hard: "That took some work, so it comes back a little sooner."
        case .good: "Solid. It comes back later, a little further apart."
        case .easy: "Easy. It comes back much later."
        case .unrecognized: "Saved. It comes back when it's due."
        }
    }

    static func ratingTag(_ rating: ReviewRating?, verdict: AnswerVerdict) -> String {
        switch rating {
        case .again: "Back soon"
        case .hard: "Back a little sooner"
        case .good: "Solid"
        case .easy: "Easy"
        case .unrecognized, nil: verdict == .correct ? "Right" : "Back soon"
        }
    }

    /// "today", "tomorrow", "on Monday", "on 3 December".
    static func relativeDay(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        if calendar.isDate(date, inSameDayAs: now) || date < now { return "today" }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(date, inSameDayAs: tomorrow) { return "tomorrow" }
        if let daysAway = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day, daysAway < 7 {
            return "on \(date.formatted(.dateTime.weekday(.wide)))"
        }
        return "on \(date.formatted(.dateTime.day().month(.wide)))"
    }
}
