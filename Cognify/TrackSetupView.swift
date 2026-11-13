//
//  TrackSetupView.swift
//  Cognify
//
//  Pick a track and a route (plan §8 v1 feature 1, Phase 4): the three
//  tracks with a line each on who they're for; then the questions the
//  chosen track needs to find the student's route (from routes_list: e.g.
//  the diploma scheme and the university; for a board switch the old and
//  new boards, class and so on); then the route found and an honest note on
//  the placement test (about 20–30 questions, 15–25 minutes, pause any
//  time) with "Start the placement test".
//
//  The questions come from the bridge, so this view knows no track's
//  questions. Each route says which choice of each question it is
//  (`LearningRouteOption.answers`), so a choice that would leave no route is
//  disabled, and the next question shows once the one before it is
//  answered. A question no route answers can't narrow the route, so it's
//  asked but never filters (`TrackSetupRouteMatching`).
//
//  Start enrols the student (or changes their route: that sets aside a
//  placement in progress, the bridge's rule) and starts the placement test;
//  "Save my route, test later" only enrols. Both send the answers to the
//  questions that pick no route (medium of instruction, academic year,
//  catch-up goals) with the enrolment, so the bridge keeps them with the
//  student (`student.profileAnswers`, put back here when the route changes).
//  The bridge replies not-built-yet for commands not built: the view says so
//  plainly.
//

import SwiftUI

// MARK: - The View

struct TrackSetupView: View {
    let learning: LearningController

    @State private var selectedTrack: LearningTrack?
    @State private var answers: [String: String] = [:]
    @State private var pickedRouteID: String?
    @State private var isSaving = false
    @State private var didPrefill = false

    var body: some View {
        TrackSetupContent(state: state, actions: actions)
            .task {
                if learning.routes == nil { await learning.refreshRoutes() }
                prefillFromCurrentRoute()
            }
            .onChange(of: learning.routes) { _, _ in prefillFromCurrentRoute() }
    }

    private var state: TrackSetupState {
        TrackSetupState(
            routes: learning.routes,
            graphStatus: learning.routes?.graph ?? learning.graphStatus,
            student: learning.student,
            hasPlacementInProgress: learning.learner?.latestPlacement?.status == .inProgress,
            selectedTrack: selectedTrack,
            answers: answers,
            pickedRouteID: pickedRouteID,
            isSaving: isSaving,
            isLoadingRoutes: learning.isLoading(.routes),
            routesNotBuilt: !learning.isBuilt(.routes),
            enrolmentNotBuilt: !learning.isBuilt(.enrolment),
            placementNotBuilt: !learning.isBuilt(.placement),
            errorMessage: learning.errorNotice(during: [.routes, .enrolment, .placement])?.message,
            isSampleData: learning.isShowingSampleData
        )
    }

    private var actions: TrackSetupActions {
        TrackSetupActions(
            selectTrack: { track in
                guard track != selectedTrack else { return }
                selectedTrack = track
                answers = [:]
                pickedRouteID = nil
            },
            answer: { questionID, choiceID in
                guard let option = state.selectedOption else { return }
                answers = TrackSetupRouteMatching.answers(answers, settingQuestion: questionID, to: choiceID, in: option)
                pickedRouteID = nil
            },
            pickRoute: { pickedRouteID = $0 },
            start: { track, routeID in save(track: track, routeID: routeID, thenStartsPlacement: true) },
            saveForLater: { track, routeID in save(track: track, routeID: routeID, thenStartsPlacement: false) },
            close: { learning.dismissFlow() },
            dismissError: { learning.dismissError() },
            retryRoutes: { Task { await learning.refreshRoutes() } }
        )
    }

    /// Changing route: start from the current route's track and answers.
    private func prefillFromCurrentRoute() {
        guard !didPrefill, let routes = learning.routes else { return }
        didPrefill = true
        guard let currentRouteID = routes.currentRouteId ?? learning.student?.routeId,
              let option = routes.tracks.first(where: { $0.routes.contains { $0.routeId == currentRouteID } }),
              let route = option.routes.first(where: { $0.routeId == currentRouteID }) else { return }
        selectedTrack = option.track
        // The route's own answers win: they're what the route is.
        answers = route.answers.merging(learning.student?.profileAnswers ?? [:]) { routeAnswer, _ in routeAnswer }
        pickedRouteID = route.routeId
    }

    /// The answers no route is picked by (the bridge stores them with the student).
    private func profileAnswers(forTrack track: LearningTrack) -> [String: String] {
        guard let option = learning.routes?.tracks.first(where: { $0.track == track }) else { return [:] }
        let routeQuestionIDs = TrackSetupRouteMatching.routeQuestionIDs(in: option)
        let askedQuestionIDs = Set(option.questions.map(\.questionId))
        return answers.filter { askedQuestionIDs.contains($0.key) && !routeQuestionIDs.contains($0.key) }
    }

    private func save(track: LearningTrack, routeID: String, thenStartsPlacement: Bool) {
        guard !isSaving else { return }
        isSaving = true
        learning.dismissError()
        Task {
            defer { isSaving = false }
            guard await learning.enrol(track: track, routeID: routeID, answers: profileAnswers(forTrack: track)) else { return }
            guard thenStartsPlacement else {
                learning.dismissFlow()
                return
            }
            await learning.startPlacement(abandoningCurrent: false)
            // The same route kept: its placement in progress carries on rather than starting over.
            if learning.presentedFlow == .trackSetup, learning.lastError?.code == .placementInProgress {
                learning.dismissError()
                await learning.resumePlacement()
            }
        }
    }
}

// MARK: - State

/// What track setup shows, as plain values.
struct TrackSetupState {
    var routes: LearningRoutes?
    var graphStatus: LearningGraphStatus?
    var student: LearningStudent?
    var hasPlacementInProgress = false
    var selectedTrack: LearningTrack?
    /// questionId → choiceId.
    var answers: [String: String] = [:]
    /// When the answers leave more than one route, the one the student picked.
    var pickedRouteID: String?
    var isSaving = false
    var isLoadingRoutes = false
    var routesNotBuilt = false
    var enrolmentNotBuilt = false
    var placementNotBuilt = false
    var errorMessage: String?
    var isSampleData = false

    var tracks: [LearningTrackOption] { routes?.tracks ?? [] }
    var selectedOption: LearningTrackOption? { tracks.first { $0.track == selectedTrack } }
    var isChangingRoute: Bool { student != nil }
    var isGraphReady: Bool { graphStatus?.isReady ?? (routes != nil) }

    /// The questions to show: each answered one, then the first unanswered.
    var visibleQuestions: [RouteQuestion] {
        guard let option = selectedOption else { return [] }
        var shown: [RouteQuestion] = []
        for question in option.questions {
            shown.append(question)
            if answers[question.questionId] == nil { break }
        }
        return shown
    }

    var allQuestionsAnswered: Bool {
        guard let option = selectedOption else { return false }
        return option.questions.allSatisfy { answers[$0.questionId] != nil }
    }

    /// The routes the answers leave.
    var matchingRoutes: [LearningRouteOption] {
        guard let option = selectedOption else { return [] }
        return TrackSetupRouteMatching.routes(in: option, matching: answers)
    }

    /// The student's route, once the answers (and a pick, when they leave several) settle it.
    var chosenRoute: LearningRouteOption? {
        guard allQuestionsAnswered else { return nil }
        let routes = matchingRoutes
        if routes.count == 1 { return routes[0] }
        return routes.first { $0.routeId == pickedRouteID }
    }

    /// The answers leave several routes and none is picked yet.
    var needsRoutePick: Bool { allQuestionsAnswered && matchingRoutes.count > 1 }
}

struct TrackSetupActions {
    var selectTrack: (LearningTrack) -> Void = { _ in }
    /// questionId, choiceId.
    var answer: (String, String) -> Void = { _, _ in }
    var pickRoute: (String) -> Void = { _ in }
    var start: (LearningTrack, String) -> Void = { _, _ in }
    var saveForLater: (LearningTrack, String) -> Void = { _, _ in }
    var close: () -> Void = {}
    var dismissError: () -> Void = {}
    var retryRoutes: () -> Void = {}
}

// MARK: - Route Matching

/// Which routes fit the answers given. Only questions some route answers
/// narrow the routes; any other question is asked but never filters (a
/// route can't be ruled out by a question it says nothing about).
enum TrackSetupRouteMatching {
    static func routeQuestionIDs(in option: LearningTrackOption) -> Set<String> {
        Set(option.routes.flatMap { $0.answers.keys })
    }

    static func routes(in option: LearningTrackOption, matching answers: [String: String]) -> [LearningRouteOption] {
        let narrowingQuestionIDs = routeQuestionIDs(in: option)
        let narrowingAnswers = answers.filter { narrowingQuestionIDs.contains($0.key) }
        return option.routes(matching: narrowingAnswers)
    }

    /// Whether picking `choiceID` for `questionID` leaves a route, with the other answers as they are.
    static func isPossible(choiceID: String, forQuestion questionID: String, in option: LearningTrackOption, answers: [String: String]) -> Bool {
        guard routeQuestionIDs(in: option).contains(questionID) else { return true }
        var trialAnswers = answers
        trialAnswers[questionID] = choiceID
        // Only the questions before this one constrain it: a later answer that clashes is dropped.
        let earlierQuestionIDs = Set(option.questions.prefix { $0.questionId != questionID }.map(\.questionId))
        let constrainingAnswers = trialAnswers.filter { earlierQuestionIDs.contains($0.key) || $0.key == questionID }
        return !routes(in: option, matching: constrainingAnswers).isEmpty
    }

    /// The answers after one is set: later answers that no route fits any more are dropped.
    static func answers(_ answers: [String: String], settingQuestion questionID: String, to choiceID: String, in option: LearningTrackOption) -> [String: String] {
        var updatedAnswers = answers
        updatedAnswers[questionID] = choiceID
        guard let answeredIndex = option.questions.firstIndex(where: { $0.questionId == questionID }) else { return updatedAnswers }
        for laterQuestion in option.questions.dropFirst(answeredIndex + 1) {
            guard let laterChoiceID = updatedAnswers[laterQuestion.questionId] else { continue }
            if !isPossible(choiceID: laterChoiceID, forQuestion: laterQuestion.questionId, in: option, answers: updatedAnswers) {
                updatedAnswers[laterQuestion.questionId] = nil
            }
        }
        return updatedAnswers
    }
}

// MARK: - Content

/// Track setup as a pure view (the snapshots draw it with `scrolls: false`).
struct TrackSetupContent: View {
    let state: TrackSetupState
    var actions = TrackSetupActions()
    var scrolls = true

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        LearningFlowScaffold(
            overline: state.isChangingRoute ? "Your route" : "Getting started",
            title: state.isChangingRoute ? "Change your route" : "Where are you starting from?",
            showsSampleBadge: state.isSampleData,
            scrolls: scrolls
        ) {
            LearningFlowExitButton(title: "Not now", hint: "Closes without changing anything", action: actions.close)
        } content: {
            VStack(alignment: .leading, spacing: LearningFlowMetrics.sectionSpacing) {
                Text("Cognify finds the maths your route needs, then checks what you already have, so you start at your real level, not your class's.")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                if let errorMessage = state.errorMessage {
                    LearningErrorBanner(message: errorMessage, onDismiss: actions.dismissError)
                }
                if state.routes == nil {
                    routesUnavailableCard
                } else {
                    if !state.isGraphReady {
                        LearningStatusCard(
                            systemImageName: "hammer",
                            title: "Not ready yet",
                            message: state.graphStatus?.message ?? "Cognify's maths map is still being written. Placement and practice open once it's ready."
                        )
                    }
                    trackSection
                    if let option = state.selectedOption, option.available {
                        questionSection(option)
                    }
                    if let track = state.selectedTrack, let route = state.chosenRoute {
                        routeCard(route)
                        placementNoteCard
                        startButtons(track: track, route: route)
                    }
                }
            }
        }
    }

    // MARK: Routes not loaded

    @ViewBuilder
    private var routesUnavailableCard: some View {
        if state.routesNotBuilt {
            LearningStatusCard(
                systemImageName: "hammer",
                title: "Choosing a route isn't built yet",
                message: "This part of Cognify is still being written. Your tracks and routes appear here once it is."
            )
        } else if state.isLoadingRoutes {
            LearningStatusCard(systemImageName: "map", title: "Getting the routes", showsProgress: true)
        } else {
            LearningStatusCard(
                systemImageName: "map",
                title: "The routes haven't loaded",
                message: "Cognify's helper may still be starting."
            ) {
                Button("Try again", action: actions.retryRoutes)
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
            }
        }
    }

    // MARK: Tracks

    private var trackSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            OverlineLabel("Your track")
            FullWindowCardRow(minimumCardWidth: 190, spacing: 12) {
                ForEach(state.tracks) { option in
                    TrackSetupTrackCard(
                        option: option,
                        isSelected: option.track == state.selectedTrack,
                        isCurrent: option.track == state.student?.track,
                        isDisabled: state.isSaving,
                        select: { actions.selectTrack(option.track) }
                    )
                }
            }
        }
    }

    // MARK: Questions

    private func questionSection(_ option: LearningTrackOption) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            ForEach(state.visibleQuestions) { question in
                VStack(alignment: .leading, spacing: 10) {
                    Text(question.prompt)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    TrackSetupWrappingLayout(spacing: 8) {
                        ForEach(question.choices) { choice in
                            TrackSetupChoiceChip(
                                label: choice.label,
                                detail: choice.detail,
                                isSelected: state.answers[question.questionId] == choice.choiceId,
                                isPossible: TrackSetupRouteMatching.isPossible(choiceID: choice.choiceId, forQuestion: question.questionId, in: option, answers: state.answers),
                                isDisabled: state.isSaving,
                                select: { actions.answer(question.questionId, choice.choiceId) }
                            )
                        }
                    }
                }
                .transition(.opacity)
            }
            if state.needsRoutePick {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Which of these is yours?")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                    TrackSetupWrappingLayout(spacing: 8) {
                        ForEach(state.matchingRoutes) { route in
                            TrackSetupChoiceChip(
                                label: route.name,
                                detail: nil,
                                isSelected: state.pickedRouteID == route.routeId,
                                isPossible: true,
                                isDisabled: state.isSaving,
                                select: { actions.pickRoute(route.routeId) }
                            )
                        }
                    }
                }
            }
            if option.questions.isEmpty, option.routes.isEmpty {
                Text("There's no route on this track yet.")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
            }
        }
        .animation(.easeOut(duration: 0.18), value: state.visibleQuestions.map(\.questionId))
    }

    // MARK: Route and the test

    private func routeCard(_ route: LearningRouteOption) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 10) {
                CardTitleLine(title: "Your route", isSample: state.isSampleData, systemImageName: "point.topleft.down.to.point.bottomright.curvepath")
                Text(route.name)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(alignment: .leading, spacing: 4) {
                    if !route.origin.isEmpty {
                        routeLine(label: "From", value: route.origin.map(\.name).joined(separator: ", "))
                    }
                    if !route.destination.isEmpty {
                        routeLine(label: "To", value: route.destination.map(\.name).joined(separator: ", "))
                    }
                }
                Text("The test looks at \(route.scopeSkillCount) skills: the \(route.goalSkillCount) your route teaches, and the ones they build on.")
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                if state.isSampleData {
                    SampleDataFootnote("An example route. Yours comes from Cognify's maths map.")
                }
            }
        }
    }

    private func routeLine(label: String, value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label)
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(Palette.tertiaryText)
                .frame(width: 34, alignment: .leading)
            Text(value)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    private var placementNoteCard: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 10) {
                CardTitleLine(title: "The placement test", systemImageName: "timer")
                Text("About 20–30 questions, 15–25 minutes")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                VStack(alignment: .leading, spacing: 6) {
                    noteLine("No marks, and no right or wrong while you take it: it only finds where to start.")
                    noteLine("I don't know is a real answer. A guess makes your starting point less accurate.")
                    noteLine("Pause any time with Esc. Your answers are saved, and you carry on where you left off.")
                    if state.isChangingRoute, state.hasPlacementInProgress {
                        noteLine("A new route means a new test: the one you'd started is set aside.", meaning: .almost)
                    }
                }
            }
        }
    }

    private func noteLine(_ text: String, meaning: CognifyMeaning? = nil) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: meaning?.symbolName ?? "circle.fill")
                .font(.system(size: meaning == nil ? 4 : 11, weight: .semibold))
                .foregroundStyle(meaning?.color ?? Palette.tertiaryText)
                .frame(width: 12)
                .accessibilityHidden(true)
            Text(text)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder
    private func startButtons(track: LearningTrack, route: LearningRouteOption) -> some View {
        let isRouteSavedWithoutTest = state.placementNotBuilt && state.student?.routeId == route.routeId
        if state.enrolmentNotBuilt {
            PracticeMeaningPanel(meaning: .info, text: "Saving a route isn't built in this version of Cognify yet, so the test can't start.")
        } else if isRouteSavedWithoutTest {
            PracticeMeaningPanel(meaning: .info, text: "Your route is saved. The placement test isn't built in this version of Cognify yet, so it can't start.")
        }
        if isRouteSavedWithoutTest {
            Button("Done", action: actions.close)
                .buttonStyle(CognifyProminentCapsuleButtonStyle())
                .keyboardShortcut(.defaultAction)
        } else {
            startAndSaveButtons(track: track, route: route)
        }
    }

    private func startAndSaveButtons(track: LearningTrack, route: LearningRouteOption) -> some View {
        HStack(spacing: 10) {
            Button {
                actions.start(track, route.routeId)
            } label: {
                Label(state.isSaving ? "Starting…" : "Start the placement test", systemImage: "arrow.right")
            }
            .buttonStyle(CognifyProminentCapsuleButtonStyle())
            .keyboardShortcut(.defaultAction)
            .disabled(state.isSaving || state.enrolmentNotBuilt)
            Button("Save my route, test later") {
                actions.saveForLater(track, route.routeId)
            }
            .buttonStyle(CognifySecondaryCapsuleButtonStyle())
            .disabled(state.isSaving || state.enrolmentNotBuilt)
            .help("Saves your route. Start the test from Today when you're ready.")
            if state.isSaving {
                ThinkingDots(color: Palette.secondaryText)
                    .accessibilityLabel("Saving")
            }
        }
    }
}

// MARK: - Parts

/// One track: its icon, name and who it's for. A track the graph has no
/// route for yet is dimmed with the reason.
private struct TrackSetupTrackCard: View {
    let option: LearningTrackOption
    let isSelected: Bool
    /// The student's track now (changing route).
    let isCurrent: Bool
    let isDisabled: Bool
    let select: () -> Void

    @State private var isHovered = false

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        let cardShape = RoundedRectangle(cornerRadius: CognifyDesign.Metrics.cardCornerRadius, style: .continuous)
        Button(action: select) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top) {
                    Image(systemName: TrackSetupTrackWords.systemImageName(for: option.track))
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(option.available ? Palette.accent : Palette.tertiaryText)
                        .frame(width: 34, height: 34)
                        .background(Circle().fill(option.available ? Palette.accent.opacity(0.14) : Color.white.opacity(0.05)))
                    Spacer(minLength: 6)
                    if !option.available {
                        Text("Coming later")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Palette.secondaryText)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(Capsule().fill(Color.white.opacity(0.06)))
                    } else if isSelected {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(Palette.accent)
                    } else if isCurrent {
                        Text("Yours now")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(Palette.secondaryText)
                    }
                }
                Text(option.title.isEmpty ? TrackSetupTrackWords.title(for: option.track) : option.title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(option.available ? Palette.primaryText : Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Text(option.summary.isEmpty ? TrackSetupTrackWords.whoItsFor(option.track) : option.summary)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                if !option.available, let unavailableReason = option.unavailableReason {
                    Text(unavailableReason)
                        .font(CognifyDesign.Typography.meta.weight(.regular))
                        .foregroundStyle(Palette.tertiaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(cardShape.fill(isSelected ? Palette.accent.mix(with: Palette.surface2, by: 0.9) : (isHovered && option.available ? Palette.surface2.mix(with: .white, by: 0.03) : Palette.surface2)))
            .overlay(cardShape.strokeBorder(isSelected ? Palette.accent.opacity(0.7) : Palette.hairline, lineWidth: isSelected ? 1.5 : 1))
            // Dimmed, but its reason stays readable (the words keep their own text colours).
            .opacity(option.available ? 1 : 0.8)
            .contentShape(cardShape)
        }
        .buttonStyle(.plain)
        .disabled(!option.available || isDisabled)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
        .accessibilityLabel(option.title.isEmpty ? TrackSetupTrackWords.title(for: option.track) : option.title)
        .accessibilityValue(option.available ? (option.summary.isEmpty ? TrackSetupTrackWords.whoItsFor(option.track) : option.summary) : "Coming later. \(option.unavailableReason ?? "")")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// A choice as a chip: its label, and a quieter detail under it ("Diplomas started 2020 to 2024").
private struct TrackSetupChoiceChip: View {
    let label: String
    let detail: String?
    let isSelected: Bool
    /// False when picking it would leave no route.
    let isPossible: Bool
    let isDisabled: Bool
    let select: () -> Void

    @State private var isHovered = false

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        let chipShape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        Button(action: select) {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: isSelected ? "largecircle.fill.circle" : "circle")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(isSelected ? Palette.accent : Palette.tertiaryText)
                    .padding(.top, 2)
                VStack(alignment: .leading, spacing: 2) {
                    Text(label)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(isPossible ? Palette.primaryText : Palette.tertiaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    if let detail {
                        Text(detail)
                            .font(CognifyDesign.Typography.meta.weight(.regular))
                            .foregroundStyle(Palette.tertiaryText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .frame(minWidth: 120, alignment: .leading)
            .background(chipShape.fill(isSelected ? Palette.selectedFill : (isHovered && isPossible ? Palette.surface2.mix(with: .white, by: 0.04) : Palette.surface2)))
            .overlay(chipShape.strokeBorder(isSelected ? Palette.selectedRim : Palette.hairline, lineWidth: 1))
            .contentShape(chipShape)
        }
        .buttonStyle(.plain)
        .disabled(!isPossible || isDisabled)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
        .help(isPossible ? (detail ?? label) : "No route for this with your other answers yet")
        .accessibilityLabel(detail.map { "\(label), \($0)" } ?? label)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .accessibilityHint(isPossible ? "" : "No route for this with your other answers yet")
    }
}

/// Chips left to right, wrapping onto new lines.
struct TrackSetupWrappingLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        let rows = rowPlacements(width: width, subviews: subviews)
        let height = rows.last.map { $0.top + $0.height } ?? 0
        let usedWidth = rows.flatMap(\.frames).map(\.maxX).max() ?? 0
        return CGSize(width: proposal.width ?? usedWidth, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for row in rowPlacements(width: bounds.width, subviews: subviews) {
            for (subviewIndex, frame) in zip(row.subviewIndices, row.frames) {
                subviews[subviewIndex].place(
                    at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                    proposal: ProposedViewSize(width: frame.width, height: frame.height)
                )
            }
        }
    }

    private struct Row {
        var subviewIndices: [Int] = []
        var frames: [CGRect] = []
        var top: CGFloat
        var height: CGFloat = 0
    }

    private func rowPlacements(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var current = Row(top: 0)
        var cursorX: CGFloat = 0
        for index in subviews.indices {
            var size = subviews[index].sizeThatFits(.unspecified)
            size.width = min(size.width, width)
            if cursorX > 0, cursorX + size.width > width {
                rows.append(current)
                current = Row(top: current.top + current.height + spacing)
                cursorX = 0
            }
            if size.width >= width {
                size.height = subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil)).height
            }
            current.subviewIndices.append(index)
            current.frames.append(CGRect(x: cursorX, y: current.top, width: size.width, height: size.height))
            current.height = max(current.height, size.height)
            cursorX += size.width + spacing
        }
        if !current.subviewIndices.isEmpty { rows.append(current) }
        return rows
    }
}

/// Words and icons for the tracks when the bridge's are missing.
enum TrackSetupTrackWords {
    static func title(for track: LearningTrack) -> String {
        switch track {
        case .lateral: "Diploma to engineering"
        case .boardSwitch: "Changing boards"
        case .catchUp: "Catching up"
        case .unrecognized: "Another track"
        }
    }

    static func whoItsFor(_ track: LearningTrack) -> String {
        switch track {
        case .lateral: "You finished a diploma and are joining BE in the second year."
        case .boardSwitch: "You're moving from one school board to another."
        case .catchUp: "You want to fill gaps from earlier classes."
        case .unrecognized: ""
        }
    }

    static func systemImageName(for track: LearningTrack) -> String {
        switch track {
        case .lateral: "graduationcap"
        case .boardSwitch: "arrow.left.arrow.right"
        case .catchUp: "stairs"
        case .unrecognized: "map"
        }
    }
}
