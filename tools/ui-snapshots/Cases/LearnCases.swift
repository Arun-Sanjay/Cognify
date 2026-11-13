//
//  LearnCases.swift
//  cognify-ui-snapshots
//
//  Snapshot cases for Learn (the start page with its length, language and
//  subject chips, a session with its header and practice card, the summary,
//  the tutor's offer of more English), the tutor's practice card in each
//  state, the card in the expanded island, Today (new student, ready, all
//  caught up, a busy day, waiting for the bridge) and Progress.
//
//  Each case is `UISnapshotCase("learn-<what>", size: …) { view }`, drawn
//  from LearningSampleData (plus this file's own variations: a busy day, a
//  new student's empty day) through each screen's pure view: ImageRenderer
//  draws nothing inside a ScrollView, and the composer and the answer field
//  are AppKit and WebKit. The answer field is its flat stand-in; the
//  composer under a session is left out. Cards draw without their Sample
//  badges here (`isSample: false`) to show the real layout, except
//  `learn-today-sample`, which shows the badges as sample data carries them.
//

import SwiftUI

func learnSnapshotCases() -> [UISnapshotCase] {
    // The window's default detail pane is about 740 wide (1040 less the 300 pt sidebar).
    let detailWidth: CGFloat = 740
    typealias Samples = LearnSnapshotSamples
    return [
        // Learn
        UISnapshotCase("learn-start", size: CGSize(width: detailWidth, height: 1240)) {
            LearnSnapshotPage { LearnScreenContent(state: Samples.startReady, onStartChat: {}, fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-start-kannada", size: CGSize(width: detailWidth, height: 1500)) {
            LearnSnapshotPage { LearnScreenContent(state: Samples.startKannadaWithSuggestion, onStartChat: {}, fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-start-narrow", size: CGSize(width: 520, height: 1500)) {
            LearnSnapshotPage { LearnScreenContent(state: Samples.startKannadaWithSuggestion, onStartChat: {}, fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-stage-suggestions", size: CGSize(width: 760, height: 900)) {
            LearnStageSuggestionsSheet()
        },
        UISnapshotCase("learn-start-resume", size: CGSize(width: detailWidth, height: 860)) {
            LearnSnapshotPage { LearnScreenContent(state: Samples.startResume, onStartChat: {}, fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-start-before-placement", size: CGSize(width: detailWidth, height: 1000)) {
            LearnSnapshotPage { LearnScreenContent(state: Samples.startBeforePlacement, onStartChat: {}) }
        },
        UISnapshotCase("learn-start-waiting", size: CGSize(width: detailWidth, height: 900)) {
            LearnSnapshotPage { LearnScreenContent(state: LearnStartState(nextStep: nil, availability: .waitingForBridge), onStartChat: {}) }
        },
        UISnapshotCase("learn-session", size: CGSize(width: 760, height: 1080), background: .transparent) {
            LearnSessionSnapshot()
        },
        UISnapshotCase("learn-session-headers", size: CGSize(width: 1400, height: 940)) {
            LearnSessionHeadersSheet()
        },
        UISnapshotCase("learn-summary", size: CGSize(width: detailWidth, height: 900)) {
            LearnSnapshotPage {
                LearnSessionSummaryContent(summary: LearningSampleData.tutorSummary, skillName: { LearningSampleData.graph.skill(withID: $0)?.name })
            }
        },
        UISnapshotCase("learn-summary-suggestion", size: CGSize(width: detailWidth, height: 1000)) {
            LearnSnapshotPage {
                LearnSessionSummaryContent(
                    summary: LearningSampleData.tutorSummary,
                    skillName: { LearningSampleData.graph.skill(withID: $0)?.name },
                    englishStageSuggestion: LearnEnglishStageSuggestion(stage: 2, language: .kannadaEnglish)
                )
            }
        },
        UISnapshotCase("learn-summary-mastered-early", size: CGSize(width: detailWidth, height: 900)) {
            LearnSnapshotPage {
                LearnSessionSummaryContent(summary: Samples.summaryEndedEarly, skillName: { LearningSampleData.graph.skill(withID: $0)?.name })
            }
        },
        // The tutor's practice card
        UISnapshotCase("learn-card-states", size: CGSize(width: 1340, height: 1720)) {
            LearnCardStatesSheet()
        },
        UISnapshotCase("learn-island-card", size: CGSize(width: 700, height: 660), background: .transparent) {
            LearnIslandCardSnapshot()
        },
        // Today
        UISnapshotCase("learn-today-new-student", size: CGSize(width: detailWidth, height: 1500)) {
            LearnSnapshotPage { TodayScreenContent(date: Samples.eveningDate, state: Samples.todayNewStudent, fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-today-hero-states", size: CGSize(width: 1420, height: 1600)) {
            TodayHeroStatesSheet()
        },
        UISnapshotCase("learn-today-ready", size: CGSize(width: detailWidth, height: 1680)) {
            LearnSnapshotPage { TodayScreenContent(date: Samples.eveningDate, state: Samples.todayReady, fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-today-caught-up", size: CGSize(width: detailWidth, height: 1640)) {
            LearnSnapshotPage { TodayScreenContent(date: Samples.eveningDate, state: Samples.todayCaughtUp, fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-today-busy", size: CGSize(width: detailWidth, height: 2000)) {
            LearnSnapshotPage { TodayScreenContent(date: Samples.morningDate, state: Samples.todayBusy, fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-today-busy-wide", size: CGSize(width: 1100, height: 1700)) {
            LearnSnapshotPage { TodayScreenContent(date: Samples.morningDate, state: Samples.todayBusy, fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-today-waiting", size: CGSize(width: detailWidth, height: 1300)) {
            LearnSnapshotPage { TodayScreenContent(date: Samples.eveningDate, state: TodayScreenState(availability: .waitingForBridge), fixedGlowTime: 2) }
        },
        UISnapshotCase("learn-today-sample", size: CGSize(width: detailWidth, height: 1760)) {
            LearnSnapshotPage { TodayScreenContent(date: Samples.eveningDate, state: .sample) }
        },
        // Progress
        UISnapshotCase("learn-progress", size: CGSize(width: detailWidth, height: 1240)) {
            LearnSnapshotPage {
                VStack(alignment: .leading, spacing: 28) {
                    ProgressSectionContent(progress: LearningSampleData.today().progress, now: Samples.eveningDate)
                    ProgressSectionContent(progress: Samples.todayNewStudent.today?.progress, hasStudent: true, now: Samples.eveningDate)
                }
            }
        },
    ]
}

// MARK: - Page Frame

/// A screen's content with the margins its scrolling page gives it
/// (FullWindowScreenScroll), at its own height, as a scroll view lays it out.
private struct LearnSnapshotPage<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: FullWindowScreenMetrics.maximumContentWidth, alignment: .leading)
            .padding(.horizontal, FullWindowScreenMetrics.horizontalMargin)
            .padding(.top, 20)
            .padding(.bottom, 36)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

// MARK: - Session

/// A session mid-way, as Learn shows it: the header, the tutor chat (its
/// maths as readable text), and the practice card at its end.
private struct LearnSessionSnapshot: View {
    var body: some View {
        VStack(spacing: 0) {
            LearnSessionHeader(tutor: LearningSampleData.tutorState, elapsedMinutes: 12)
                .padding(.horizontal, 24)
                .padding(.top, 12)
            VStack(alignment: .leading, spacing: 14) {
                ForEach(LearnSnapshotSamples.tutorConversation) { chatMessage in
                    ConversationMessageRow(
                        chatMessage: chatMessage,
                        screenshots: [],
                        screenshotsFolderPath: nil,
                        openScreenshot: { _ in },
                        showsMathAsText: true
                    )
                }
                TutorPracticeCardPanel(
                    card: LearningSampleData.tutorCard,
                    draftLatex: "6\\sqrt{2}",
                    drawsAnswerFieldAsStandIn: true,
                    standInIsFocused: true,
                    fixedTime: 0.4
                )
                .padding(.top, 4)
            }
            .environment(\.markdownProseStyle, .tutorProse)
            .padding(.horizontal, 32)
            .padding(.top, 14)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(CognifyDesign.Palette.contentBlack)
    }
}

/// The header in each of its states, at the window's width and a narrow one.
private struct LearnSessionHeadersSheet: View {
    private typealias Samples = LearnSnapshotSamples

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Session header: the lesson's steps for a new skill, other steps as a chip, notes, and narrow widths")
            HStack(alignment: .top, spacing: 20) {
                VStack(alignment: .leading, spacing: 16) {
                    labeled("Brief (step 1)", Samples.tutor(step: .brief), width: 680)
                    labeled("Worked example (step 3)", Samples.tutor(step: .workedExample), width: 680)
                    labeled("On your own, wrapping up after a long time on it", Samples.tutor(step: .independentCheck, remediation: .wrapUp), width: 680)
                    labeled("A building block first, then back", Samples.buildingBlockTutor, width: 680)
                }
                VStack(alignment: .leading, spacing: 16) {
                    labeled("Narrow: only the current step is named", Samples.tutor(step: .guidedPractice), width: 420)
                    labeled("A review (no steps)", Samples.tutor(step: .practice), width: 420)
                    labeled("Quick recall", Samples.retrievalTutor, width: 420)
                    labeled("Mastered", Samples.tutor(step: .mastered), width: 420)
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func labeled(_ caption: String, _ tutor: TutorStateView, width: CGFloat) -> some View {
        SnapshotLabeled(caption) {
            LearnSessionHeader(tutor: tutor, elapsedMinutes: 9)
                .frame(width: width)
        }
    }
}

// MARK: - Today's Hero

/// The hero card in every state: each next step, starting, an error, a
/// session to carry on, and the waits (the bridge starting, not built yet).
private struct TodayHeroStatesSheet: View {
    private typealias Samples = LearnSnapshotSamples
    private let cardWidth: CGFloat = 660

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Today's hero card: the next step in each state (the glow is held still at 2 s)")
            HStack(alignment: .top, spacing: 24) {
                VStack(alignment: .leading, spacing: 18) {
                    hero("Pick your route", Samples.todayNewStudent)
                    hero("Take the placement test", Samples.withStep(Samples.todayNewStudent, .needsPlacement, hasStudent: true))
                    hero("Finish the placement test", Samples.todayPlacementInProgress)
                    hero("The map is still being built", Samples.graphBuilding)
                    hero("Waiting for the bridge", TodayScreenState(availability: .waitingForBridge))
                }
                VStack(alignment: .leading, spacing: 18) {
                    hero("Carry on with today's session", Samples.todayResume)
                    hero("Planning (Start pressed)", Samples.todayStarting)
                    hero("All caught up", Samples.todayCaughtUp)
                    hero("Tutor sessions not built yet", Samples.todayTutorNotBuilt)
                    hero("A failure, in the bridge's words", Samples.todayFailed)
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func hero(_ caption: String, _ state: TodayScreenState) -> some View {
        SnapshotLabeled(caption) {
            TodayHeroCard(state: state, now: Samples.eveningDate, fixedGlowTime: 2, onAction: { _ in })
                .frame(width: cardWidth)
        }
    }
}

// MARK: - Moving Toward English

/// The tutor's offer of more English, at each stage it can suggest, and with sample data.
private struct LearnStageSuggestionsSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            SnapshotSectionTitle("After a session: the tutor suggests the next English stage; only the student's yes applies it")
            suggestion("Kannada, stage 0 → 1: only new terms explained", LearnEnglishStageSuggestion(stage: 1, language: .kannada))
            suggestion("Kanglish, stage 1 → 2: mostly English", LearnEnglishStageSuggestion(stage: 2, language: .kannadaEnglish))
            suggestion("Hindi, stage 2 → 3: English, Hindi on request", LearnEnglishStageSuggestion(stage: 3, language: .hindi))
            suggestion("Sample data carries its badge", LearnEnglishStageSuggestion(stage: 2, language: .hindiEnglish), isSample: true)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func suggestion(_ caption: String, _ suggestion: LearnEnglishStageSuggestion, isSample: Bool = false) -> some View {
        SnapshotLabeled(caption) {
            LearnEnglishStageSuggestionCard(suggestion: suggestion, isSample: isSample) { _ in }
                .frame(width: 700)
        }
    }
}

// MARK: - Card States

private struct LearnCardStatesSheet: View {
    private typealias Samples = LearnSnapshotSamples
    private let cardWidth: CGFloat = 410

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            SnapshotSectionTitle("The tutor's practice card. THE ANSWER FIELD IS A FLAT STAND-IN (a WKWebView can't be drawn here)")
            HStack(alignment: .top, spacing: 20) {
                VStack(alignment: .leading, spacing: 18) {
                    card("New problem, guided: steps so far, field focused", Samples.guidedCard, focused: true)
                    card("Checking", Samples.guidedCard, draft: "6\\sqrt{2}", isChecking: true)
                    card("Not quite, the slip named", Samples.guidedCard, feedback: Samples.wrongWithSlip, draft: "3\\sqrt{8}")
                    card("Right: done, Carry On", Samples.guidedCard, feedback: Samples.rightWithSolution, draft: "6\\sqrt{2}")
                }
                VStack(alignment: .leading, spacing: 18) {
                    card("Multiple choice, one picked", Samples.choiceCard, selectedChoiceID: "choice-sample-b")
                    card("Multiple choice, a wrong pick", Samples.choiceCard, feedback: LearningSampleData.feedbackIncorrect)
                    card("I don't know: worked through", Samples.guidedCard, feedback: Samples.dontKnowWithSolution)
                }
                VStack(alignment: .leading, spacing: 18) {
                    card("On your own: no hints", Samples.noHelpCard)
                    card("The answer offered (after hints)", Samples.guidedCard, draft: "3\\sqrt{8}", mayRevealAnswer: true)
                    card("Couldn't read it: nothing recorded", Samples.guidedCard, feedback: Samples.unreadable, draft: "6\\sqrt{")
                    card("A worked example to read", Samples.workedExampleCard)
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func card(
        _ caption: String,
        _ tutorCard: TutorPracticeCard,
        feedback: AnswerFeedback? = nil,
        draft: String = "",
        selectedChoiceID: String? = nil,
        isChecking: Bool = false,
        focused: Bool = false,
        mayRevealAnswer: Bool = false
    ) -> some View {
        SnapshotLabeled(caption) {
            TutorPracticeCardPanel(
                card: tutorCard,
                feedback: feedback,
                draftLatex: draft,
                selectedChoiceID: selectedChoiceID,
                isChecking: isChecking,
                mayRevealAnswer: mayRevealAnswer,
                drawsAnswerFieldAsStandIn: true,
                standInIsFocused: focused,
                fixedTime: 0.4
            )
            .frame(width: cardWidth)
        }
    }
}

// MARK: - Island

/// The expanded island's conversation pane (its width: 875 less the 12 pt
/// margin and the 256 pt sidebar) on the island's black, with the card in
/// its island style.
private struct LearnIslandCardSnapshot: View {
    var body: some View {
        VStack(spacing: 0) {
            Text("Today's session · Simplify surds")
                .font(CognifyDesign.Typography.islandLabel)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .padding(.horizontal, 10)
                .padding(.vertical, 3)
                .background(Capsule().fill(CognifyDesign.Palette.hoverFill))
                .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
                .padding(.top, 14)
                .padding(.bottom, 10)
            VStack(alignment: .leading, spacing: 14) {
                ForEach(LearnSnapshotSamples.tutorConversation.suffix(2)) { chatMessage in
                    ConversationMessageRow(chatMessage: chatMessage, screenshots: [], screenshotsFolderPath: nil, openScreenshot: { _ in }, showsMathAsText: true)
                }
                TutorPracticeCardPanel(
                    card: LearningSampleData.tutorCard,
                    feedback: LearnSnapshotSamples.wrongWithSlip,
                    draftLatex: "3\\sqrt{8}",
                    style: .island,
                    drawsAnswerFieldAsStandIn: true,
                    fixedTime: 0.4
                )
            }
            .padding(.horizontal, 28)
            Spacer(minLength: 0)
            Text("composer (Liquid Glass and a text field: not drawn here)")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                .frame(maxWidth: .infinity)
                .frame(height: 40)
                .background(Capsule().fill(Color.white.opacity(0.05)))
                .padding(.horizontal, 24)
                .padding(.bottom, 12)
        }
        .frame(width: 607, height: 620)
        .background(
            RoundedRectangle(cornerRadius: 28, style: .continuous)
                .fill(CognifyDesign.Palette.notchBlack)
        )
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Samples

/// This file's sample states, built from LearningSampleData (our own words; no real student).
enum LearnSnapshotSamples {
    static func sampleDate(hour: Int, minute: Int) -> Date {
        Calendar.current.date(from: DateComponents(year: 2026, month: 11, day: 13, hour: hour, minute: minute)) ?? Date(timeIntervalSince1970: 1_794_580_000)
    }

    static let eveningDate = sampleDate(hour: 18, minute: 40)
    static let morningDate = sampleDate(hour: 8, minute: 15)

    // MARK: Learn

    static let subjects = [
        LearnSubjectChoice(id: "subject-maths-2", name: "Engineering Mathematics II"),
        LearnSubjectChoice(id: "subject-mechanics", name: "Engineering Mechanics"),
        LearnSubjectChoice(id: "subject-bridge-course", name: "Bridge course: diploma to BE"),
    ]

    static var startReady: LearnStartState {
        LearnStartState(
            nextStep: .ready,
            planPreview: LearningSampleData.heroReady.planPreview,
            plannedMinutes: LearningSampleData.heroReady.estimatedMinutes,
            subjects: subjects,
            sessionMinutes: 20,
            chosenSubjectID: "subject-maths-2"
        )
    }

    /// A Kannada-first student (a preview language) with the tutor's offer of more English waiting.
    static var startKannadaWithSuggestion: LearnStartState {
        var state = startReady
        state.sessionMinutes = 30
        state.explanationLanguage = .kannada
        state.englishStageSuggestion = LearnEnglishStageSuggestion(stage: 1, language: .kannada)
        return state
    }

    static var startResume: LearnStartState {
        var state = startReady
        state.unfinishedSession = LearnUnfinishedSession(LearningSampleData.tutorState)
        return state
    }

    static var startBeforePlacement: LearnStartState {
        LearnStartState(nextStep: .needsPlacement)
    }

    // MARK: Session

    static func tutor(step: TutorStep, remediation: TutorRemediationStatus = .none) -> TutorStateView {
        var tutor = LearningSampleData.tutorState
        tutor.step = step
        tutor.remediation = remediation
        return tutor
    }

    static var buildingBlockTutor: TutorStateView {
        var tutor = tutor(step: .prerequisiteProbe)
        tutor.skillName = "Prime factors"
        tutor.returnsToSkillName = "Simplify surds"
        return tutor
    }

    static var retrievalTutor: TutorStateView {
        var tutor = tutor(step: .practice)
        tutor.segmentNumber = 5
        tutor.segments = tutor.segments.map { segment in
            var segment = segment
            segment.state = segment.index < 4 ? .done : .current
            if segment.index < 4 { segment.result = .correct }
            return segment
        }
        tutor.retrieval = TutorRetrievalProgress(questionNumber: 2, questionCount: 3)
        return tutor
    }

    static let tutorConversation: [CompanionChatMessage] = [
        CompanionChatMessage(
            role: "assistant",
            text: "A surd simplifies when a square number hides inside it. Look for the biggest square that divides the number: for $\\sqrt{50}$ that's $25$, so $\\sqrt{50} = \\sqrt{25}\\sqrt{2} = 5\\sqrt{2}$.",
            inputMode: nil, completionStatus: "complete", timestamp: "2026-11-13T13:04:00.000Z"
        ),
        CompanionChatMessage(
            role: "user", text: "Got it, carry on.",
            inputMode: "typed", completionStatus: "complete", timestamp: "2026-11-13T13:04:40.000Z"
        ),
        CompanionChatMessage(
            role: "assistant",
            text: "Your turn, with the first step done for you. Which square is hiding in $72$?",
            inputMode: nil, completionStatus: "complete", timestamp: "2026-11-13T13:05:00.000Z"
        ),
    ]

    static let summaryEndedEarly = TutorSessionSummaryView(
        chatSessionId: "chat-sample-tutor",
        tutorSessionId: "session-sample-early",
        endedEarly: true,
        minutes: 9,
        segments: [
            TutorSegmentSummary(kind: .quickWin, skillId: "ALG.LIN.SOLVE", skillName: "Solve a linear equation", result: .correct),
            TutorSegmentSummary(kind: .newSkill, skillId: "ALG.NUM.SURDS", skillName: "Simplify surds", result: .mastered),
            TutorSegmentSummary(kind: .review, skillId: "ALG.QUAD.FACTOR", skillName: "Solve a quadratic by factorising", result: .wrong),
            TutorSegmentSummary(kind: .noHelpCheck, skillId: "ALG.NUM.INDICES", skillName: "Laws of indices", result: .deferred),
        ],
        masteredSkillIds: ["ALG.NUM.SURDS"],
        deferredSkillIds: ["ALG.NUM.INDICES"],
        resumeSkillId: "ALG.QUAD.FACTOR"
    )

    // MARK: Cards

    static let guidedCard = LearningSampleData.tutorCard

    static var choiceCard: TutorPracticeCard {
        TutorPracticeCard(
            itemId: LearningSampleData.multipleChoiceItem.itemId,
            skillId: LearningSampleData.multipleChoiceItem.skillId,
            skillName: "Solve a quadratic by factorising",
            detail: "1 of 2",
            item: LearningSampleData.multipleChoiceItem,
            purpose: .review,
            offersHelp: true,
            shownStepsMarkdown: []
        )
    }

    static var noHelpCard: TutorPracticeCard {
        var card = LearningSampleData.tutorCard
        card.itemId = "ALG.NUM.SURDS.SAMPLE5"
        card.purpose = .noHelpCheck
        card.offersHelp = false
        card.detail = nil
        card.shownStepsMarkdown = []
        card.item.itemId = "ALG.NUM.SURDS.SAMPLE5"
        card.item.promptMarkdown = "Simplify $\\sqrt{98}$."
        return card
    }

    static var workedExampleCard: TutorPracticeCard {
        var card = LearningSampleData.tutorCard
        card.itemId = "ALG.NUM.SURDS.SAMPLE6"
        card.purpose = .workedExample
        card.detail = nil
        card.item.itemId = "ALG.NUM.SURDS.SAMPLE6"
        card.item.promptMarkdown = "Simplify $\\sqrt{48}$."
        card.shownStepsMarkdown = ["$48 = 16 \\times 3$", "$\\sqrt{48} = \\sqrt{16}\\sqrt{3}$", "$= 4\\sqrt{3}$"]
        return card
    }

    static let wrongWithSlip = AnswerFeedback(
        itemId: LearningSampleData.tutorCard.itemId,
        verdict: .incorrect,
        feedbackMarkdown: "Not quite: $3\\sqrt{8}$ still has a square inside, since $8 = 4 \\times 2$.",
        chosenChoiceId: nil,
        misconception: MisconceptionNote(
            misconceptionId: "MIS.ALG.NUM.SURDS.FIRST-SQUARE",
            text: "Takes the first square factor found, not the largest.",
            remediation: "Use the largest square that divides the number: for 72 that's 36."
        ),
        solution: nil,
        recorded: true
    )

    static let rightWithSolution = AnswerFeedback(
        itemId: LearningSampleData.tutorCard.itemId,
        verdict: .correct,
        feedbackMarkdown: "That's right: $\\sqrt{72} = 6\\sqrt{2}$.",
        chosenChoiceId: nil,
        misconception: nil,
        solution: ItemSolution(answerLatex: "6\\sqrt{2}", correctChoiceId: nil, stepsMarkdown: ["$72 = 36 \\times 2$", "$\\sqrt{72} = \\sqrt{36}\\sqrt{2} = 6\\sqrt{2}$"]),
        recorded: true
    )

    static let dontKnowWithSolution = AnswerFeedback(
        itemId: LearningSampleData.tutorCard.itemId,
        verdict: .dontKnow,
        feedbackMarkdown: "That's fine. Here's how it goes, then one like it for you.",
        chosenChoiceId: nil,
        misconception: nil,
        solution: rightWithSolution.solution,
        recorded: true
    )

    static let unreadable = AnswerFeedback(
        itemId: LearningSampleData.tutorCard.itemId,
        verdict: .unreadable,
        feedbackMarkdown: "That answer couldn't be read: a square root is left open. Nothing was recorded; fix it and check again.",
        chosenChoiceId: nil,
        misconception: nil,
        solution: nil,
        recorded: false
    )

    // MARK: Today

    static var todayReady: TodayScreenState {
        TodayScreenState(today: LearningSampleData.today(), nextStep: .ready, hasStudent: true, hasPlacementResult: true)
    }

    static var todayNewStudent: TodayScreenState {
        var summary = LearningSampleData.today(hero: LearningSampleData.heroNeedsRoute)
        summary.dueReviews = DueReviews(count: 0, skills: [])
        summary.streak = StreakSummary(
            current: 0,
            longest: 0,
            activeToday: false,
            days: LearningSampleData.activityDays.map { ActivityDay(date: $0.date, minutes: 0, active: false) }
        )
        summary.gapsFixedThisWeek = GapsFixed(count: 0, skills: [])
        summary.exam = nil
        summary.progress = ProgressSummary(strands: [], weeklyMinutes: [], activeMisconceptions: [], placementComparison: nil)
        return TodayScreenState(today: summary, nextStep: .needsRoute, hasStudent: false)
    }

    static var todayPlacementInProgress: TodayScreenState {
        var state = todayNewStudent
        state.today?.hero = LearningSampleData.heroPlacementInProgress
        state.nextStep = .placementInProgress
        state.hasStudent = true
        state.placementProgress = (6, 30)
        return state
    }

    static func withStep(_ state: TodayScreenState, _ step: TodayHeroState, hasStudent: Bool) -> TodayScreenState {
        var changed = state
        changed.nextStep = step
        changed.today?.hero.state = step
        changed.hasStudent = hasStudent
        return changed
    }

    static var graphBuilding: TodayScreenState {
        var state = withStep(todayNewStudent, .graphNotReady, hasStudent: false)
        state.graphMessage = LearningSampleData.graphStatusBuilding.message
        return state
    }

    static var todayResume: TodayScreenState {
        var state = todayReady
        state.unfinishedSession = LearnUnfinishedSession(LearningSampleData.tutorState)
        return state
    }

    static var todayStarting: TodayScreenState {
        var state = todayReady
        state.isStartingSession = true
        return state
    }

    static var todayTutorNotBuilt: TodayScreenState {
        var state = todayReady
        state.tutorSessionsAvailable = false
        return state
    }

    static var todayFailed: TodayScreenState {
        var state = todayReady
        state.heroErrorMessage = "Couldn't plan a session: the maths map has no items for your next skills yet."
        return state
    }

    static var todayCaughtUp: TodayScreenState {
        var summary = LearningSampleData.today(hero: TodayHero(
            state: .allCaughtUp,
            estimatedMinutes: nil,
            planPreview: [],
            placementAnsweredCount: nil,
            placementAboutTotal: nil,
            nextReviewAt: "2026-11-14T09:00:00.000Z",
            message: nil
        ))
        summary.dueReviews = DueReviews(count: 0, skills: [])
        return TodayScreenState(today: summary, nextStep: .allCaughtUp, hasStudent: true, hasPlacementResult: true)
    }

    /// A heavy day, to see long names and full lists: many reviews, a long
    /// streak, gaps from several classes, an exam three days away.
    static var todayBusy: TodayScreenState {
        var summary = LearningSampleData.today()
        summary.hero.estimatedMinutes = 30
        summary.hero.planPreview = [
            PlanPreviewItem(kind: .quickWin, skillId: "ALG.LIN.SOLVE", title: "Warm-up: Solve a linear equation with brackets on both sides", estimatedMinutes: 2),
            PlanPreviewItem(kind: .review, skillId: "ALG.QUAD.STANDARD-FORM", title: "Review: Write a quadratic in standard form", estimatedMinutes: 3),
            PlanPreviewItem(kind: .review, skillId: "TRIG.RATIOS.STANDARD", title: "Review: Values at 30°, 45° and 60°", estimatedMinutes: 3),
            PlanPreviewItem(kind: .newSkill, skillId: "CALC.DIFF.CHAIN", title: "New: The chain rule", estimatedMinutes: 12),
            PlanPreviewItem(kind: .noHelpCheck, skillId: "CALC.DIFF.CHAIN", title: "On your own: The chain rule", estimatedMinutes: 3),
            PlanPreviewItem(kind: .retrieval, skillId: nil, title: "Quick recall: 4 questions", estimatedMinutes: 6),
        ]
        let reviewNames = [
            "Write a quadratic in standard form", "Values at 30°, 45° and 60°", "Laws of indices",
            "Solve simultaneous linear equations by elimination", "Area of a sector", "Rationalise a denominator",
        ]
        summary.dueReviews = DueReviews(count: 14, skills: reviewNames.enumerated().map { index, name in
            DueReviewSkill(skillId: "BUSY.REVIEW.\(index)", name: name, gradeLabel: index % 2 == 0 ? "Class 10" : "Class 9", dueAt: "2026-11-1\(index % 3)T08:00:00.000Z")
        })
        summary.streak = StreakSummary(
            current: 23,
            longest: 23,
            activeToday: false,
            days: LearningSampleData.activityDays.enumerated().map { index, day in
                ActivityDay(date: day.date, minutes: index < 61 && index % 5 == 0 ? 0 : Double(8 + (index * 11) % 40), active: !(index < 61 && index % 5 == 0))
            }
        )
        summary.gapsFixedThisWeek = GapsFixed(count: 6, skills: [
            FixedGap(skillId: "BUSY.GAP.1", name: "Add and subtract fractions", fromGradeLabel: "Class 8", fixedAt: "2026-11-10T17:30:00.000Z"),
            FixedGap(skillId: "BUSY.GAP.2", name: "Distance between two points", fromGradeLabel: "Class 9", fixedAt: "2026-11-11T17:30:00.000Z"),
            FixedGap(skillId: "BUSY.GAP.3", name: "Expand and simplify brackets with negative terms", fromGradeLabel: "Class 8", fixedAt: "2026-11-11T18:30:00.000Z"),
            FixedGap(skillId: "BUSY.GAP.4", name: "Pythagoras' theorem", fromGradeLabel: "Class 9", fixedAt: "2026-11-12T18:30:00.000Z"),
            FixedGap(skillId: "BUSY.GAP.5", name: "Gradient of a line", fromGradeLabel: "Class 10", fixedAt: "2026-11-12T19:30:00.000Z"),
            FixedGap(skillId: "BUSY.GAP.6", name: "Percentages", fromGradeLabel: "Class 8", fixedAt: "2026-11-13T07:30:00.000Z"),
        ])
        summary.exam = ExamCountdown(date: "2026-11-16", label: "Engineering Mathematics II (VTU, semester 2)", daysLeft: 3)
        summary.progress.strands = [
            StrandProgress(strandId: "ALG", name: "Algebra", skillCount: 11, masteredCount: 7, knownCount: 2, share: 9.0 / 11.0),
            StrandProgress(strandId: "TRIG", name: "Geometry and trigonometry", skillCount: 7, masteredCount: 3, knownCount: 2, share: 5.0 / 7.0),
            StrandProgress(strandId: "CALC", name: "Calculus", skillCount: 8, masteredCount: 2, knownCount: 1, share: 3.0 / 8.0),
            StrandProgress(strandId: "ENG", name: "Engineering maths: matrices, vectors and complex numbers", skillCount: 5, masteredCount: 0, knownCount: 1, share: 0.2),
            StrandProgress(strandId: "STAT", name: "Statistics and probability", skillCount: 6, masteredCount: 0, knownCount: 0, share: 0),
        ]
        summary.progress.activeMisconceptions += [
            ActiveMisconception(
                misconceptionId: "MIS.BUSY.1",
                text: "Flips the inequality sign only sometimes when multiplying or dividing both sides by a negative number.",
                skillId: "ALG.LIN.INEQUALITIES",
                skillName: "Linear inequalities",
                lastSeenAt: "2026-11-13T07:50:00.000Z"
            ),
            ActiveMisconception(
                misconceptionId: "MIS.BUSY.2",
                text: "Reads −3² as (−3)².",
                skillId: "ALG.NUM.INDICES",
                skillName: "Laws of indices",
                lastSeenAt: "2026-11-02T07:50:00.000Z"
            ),
        ]
        return TodayScreenState(today: summary, nextStep: .ready, hasStudent: true, hasPlacementResult: true)
    }
}
