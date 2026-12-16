//
//  KnowledgeMapView.swift
//  Cognify
//
//  Map: the student's own knowledge graph (plan §7 and §8, Phase 2). The
//  whole graph at once, strands down the side and classes across, every
//  skill a dot: mastered glows Mint, ready to learn pulses Violet, gaps are
//  Amber with the class they come from, unknown is dim, a due review is a
//  hollow Mint ring, and the route's goals are diamonds. Clicking a skill
//  zooms into its cluster (what it builds on from elsewhere, its skills in
//  order, what comes next), and the detail panel has Learn this and
//  Practise this. Search finds a skill by name; "My route" narrows the map
//  to the route's goals and everything under them; the list view is the
//  way through for VoiceOver and the keyboard.
//
//  Honest states: no map yet (loading, not built, missing, still being
//  written, unreadable) gets a notice instead of a drawing; a graph with no
//  student, or no finished placement, is drawn with every skill "not placed
//  yet" and a button to take the placement test.
//
//  `KnowledgeMapView` reads LearningController; `KnowledgeMapScreenContent`
//  is the pure page (what the snapshots draw). Map takes the skill from a
//  `.map(skillID:)` window request itself (FullAppView only switches screens).
//

import SwiftUI

struct KnowledgeMapView: View {
    /// The graph and the student's place on it (`learning.graph`, `learning.learner`).
    let learning: LearningController

    /// The window request already acted on, so coming back to Map later doesn't reopen its skill.
    private static var lastHandledWindowRequestID: UUID?

    @State private var focusRequest: KnowledgeMapFocusRequest?

    var body: some View {
        KnowledgeMapScrollPage { scrollToMapSection in
            KnowledgeMapScreenContent(
                screen: KnowledgeMapScreenState(learning: learning),
                actions: actions,
                focusRequest: focusRequest,
                scrollToMapSection: scrollToMapSection
            )
        }
        .onAppear { take(learning.windowRequest) }
        .onChange(of: learning.windowRequest) { _, request in take(request) }
    }

    private var actions: KnowledgeMapActions {
        KnowledgeMapActions(
            practise: { skillID in learning.requestWindowScreen(.practice(skillID: skillID)) },
            // A session that starts on this skill, at Learn's length, in the saved language.
            learn: { skillID in learning.startLearnSession(focusSkillID: skillID) },
            takePlacementTest: { takePlacementTest() },
            skillShown: { skillID in Task { await learning.loadSkillForecast(skillID: skillID) } }
        )
    }

    private func takePlacementTest() {
        guard learning.hasStudent else {
            learning.present(.trackSetup)
            return
        }
        if learning.learner?.latestPlacement?.status == .inProgress {
            Task { await learning.resumePlacement() }
        } else {
            Task { await learning.startPlacement() }
        }
    }

    private func take(_ request: LearningWindowRequest?) {
        guard let request, request.id != Self.lastHandledWindowRequestID else { return }
        guard case .map(let skillID) = request.screen else { return }
        Self.lastHandledWindowRequestID = request.id
        if let skillID { focusRequest = KnowledgeMapFocusRequest(skillID: skillID) }
    }
}

/// "Show this skill": from a window request (Today, Practice, the tutor).
struct KnowledgeMapFocusRequest: Equatable {
    let id = UUID()
    let skillID: String
}

/// The plain values the Map draws, read from LearningController (or built for snapshots).
struct KnowledgeMapScreenState {
    var isBridgeReady = true
    var graphStatus: LearningGraphStatus?
    var graph: LearningGraphView?
    var learner: LearnerState?
    var isShowingSampleData = false
    var isStartingTutorSession = false
    /// False when the bridge said graph_get isn't built yet.
    var isGraphCommandBuilt = true
    /// The knowledge tracing model's view of the open skill, when it has one.
    var skillForecast: SkillForecast?
}

extension KnowledgeMapScreenState {
    init(learning: LearningController) {
        self.init(
            isBridgeReady: learning.isBridgeReady,
            graphStatus: learning.graphStatus,
            graph: learning.graph,
            learner: learning.learner,
            isShowingSampleData: learning.isShowingSampleData,
            isStartingTutorSession: learning.isStartingTutorSession,
            isGraphCommandBuilt: learning.isBuilt(.graph),
            skillForecast: learning.skillForecast
        )
    }

    /// LearningController's sample scenarios (previews and snapshots).
    static func sample(_ scenario: LearningController.SampleScenario = .placed) -> KnowledgeMapScreenState {
        KnowledgeMapScreenState(learning: .sample(scenario))
    }
}

/// What the Map's buttons do (the wrapper sends them to LearningController).
struct KnowledgeMapActions {
    var practise: (String) -> Void = { _ in }
    var learn: (String) -> Void = { _ in }
    var takePlacementTest: () -> Void = {}
    /// A skill's panel opened.
    var skillShown: (String) -> Void = { _ in }
}

/// Where the student is on the Map: the scope, map or list, the search,
/// the cluster zoomed into and the skill shown. Snapshots start from any of these.
struct KnowledgeMapViewState: Equatable {
    enum DisplayMode: Hashable {
        case map
        case list
    }

    var scope: KnowledgeMapScope = .route
    var displayMode: DisplayMode = .map
    var searchText = ""
    var zoomedClusterID: String?
    var selectedSkillID: String?
    var expandedStrandIDs: Set<String> = []
    /// A skill drawn as pointed at (snapshots; the app follows the pointer).
    var highlightedSkillID: String?
}

enum KnowledgeMapScreenMetrics {
    /// Wider than the other screens' column: a map uses the room it's given.
    static let maximumContentWidth: CGFloat = 1180
    /// The detail panel sits beside a zoomed cluster from this wide (otherwise under it).
    static let detailPanelWidth: CGFloat = 330
    static let zoomedClusterMinimumWidth: CGFloat = 600
    static let mapSectionID = "knowledge-map-section"
}

// MARK: - Page

/// The Map's scrolling page: the window's margins and ink, like the other
/// screens, but a wider column; it can scroll to the map's controls when a
/// cluster opens.
private struct KnowledgeMapScrollPage<Content: View>: View {
    @ViewBuilder let content: (_ scrollToMapSection: @escaping () -> Void) -> Content

    var body: some View {
        ScrollViewReader { scrollProxy in
            ScrollView(.vertical) {
                content({
                    withAnimation(.easeInOut(duration: 0.25)) {
                        scrollProxy.scrollTo(KnowledgeMapScreenMetrics.mapSectionID, anchor: .top)
                    }
                })
                .frame(maxWidth: KnowledgeMapScreenMetrics.maximumContentWidth, alignment: .leading)
                .padding(.horizontal, FullWindowScreenMetrics.horizontalMargin)
                .padding(.top, 20)
                .padding(.bottom, 36)
                .frame(maxWidth: .infinity)
            }
        }
        .background(CognifyDesign.Palette.windowBackground)
        .environment(\.colorScheme, .dark)
    }
}

// MARK: - Screen Content

/// The Map's page as a pure view of plain values. `fixedTime` draws one
/// moment of the Violet pulse instead of running a timeline; `reduceMotion`
/// forces the Reduce Motion look; `drawsSearchFieldAsStandIn` draws the
/// search field without a TextField (ImageRenderer can't draw one).
struct KnowledgeMapScreenContent: View {
    let screen: KnowledgeMapScreenState
    var actions = KnowledgeMapActions()
    var focusRequest: KnowledgeMapFocusRequest?
    var scrollToMapSection: (() -> Void)?
    var fixedTime: TimeInterval?
    var reduceMotion: Bool?
    var drawsSearchFieldAsStandIn = false

    @State private var viewState: KnowledgeMapViewState

    private typealias Palette = CognifyDesign.Palette

    init(
        screen: KnowledgeMapScreenState,
        actions: KnowledgeMapActions = KnowledgeMapActions(),
        focusRequest: KnowledgeMapFocusRequest? = nil,
        scrollToMapSection: (() -> Void)? = nil,
        initialViewState: KnowledgeMapViewState = KnowledgeMapViewState(),
        fixedTime: TimeInterval? = nil,
        reduceMotion: Bool? = nil,
        drawsSearchFieldAsStandIn: Bool = false
    ) {
        self.screen = screen
        self.actions = actions
        self.focusRequest = focusRequest
        self.scrollToMapSection = scrollToMapSection
        self.fixedTime = fixedTime
        self.reduceMotion = reduceMotion
        self.drawsSearchFieldAsStandIn = drawsSearchFieldAsStandIn
        _viewState = State(initialValue: initialViewState)
    }

    /// The sample student's map, as the window's own snapshots draw it.
    init(fixedTime: TimeInterval?) {
        self.init(screen: .sample(.placed), fixedTime: fixedTime, drawsSearchFieldAsStandIn: true)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: FullWindowScreenMetrics.sectionSpacing) {
            FullWindowScreenHeader(
                overline: "Knowledge map",
                title: "Map",
                subtitle: "Your maths, skill by skill, by strand and class: what you've mastered, what you're ready for next, and the gaps underneath. Click a skill to learn it or practise it."
            )
            if let graph = screen.graph {
                mapPage(KnowledgeMapContent(graph: graph, learner: screen.learner, scope: viewState.scope))
            } else {
                noMapNotice
            }
        }
        .onAppear { apply(focusRequest) }
        .onChange(of: focusRequest) { _, request in apply(request) }
        .onChange(of: viewState.zoomedClusterID) { _, clusterID in
            if clusterID != nil { scrollToMapSection?() }
        }
    }

    // MARK: The Map

    @ViewBuilder
    private func mapPage(_ map: KnowledgeMapContent) -> some View {
        let query = viewState.searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        let resultIDs = query.isEmpty ? [] : map.skillIDs(matching: query, limit: 1_000)
        statusNotice(map)
        summaryCard(map)
        VStack(alignment: .leading, spacing: 14) {
            controls(map, resultIDs: resultIDs)
            if !query.isEmpty {
                KnowledgeMapSearchResults(map: map, query: query, resultIDs: resultIDs, onOpenSkill: { open($0, in: map) })
            }
            if let clusterID = viewState.zoomedClusterID, map.cluster(withID: clusterID) != nil, !map.visibleSkillIDs(inCluster: clusterID).isEmpty {
                zoomedCluster(clusterID, map: map)
                    .transition(.opacity)
            } else if viewState.displayMode == .list {
                KnowledgeMapSkillList(map: map, expandedStrandIDs: $viewState.expandedStrandIDs, onOpenSkill: { open($0, in: map) })
                    .transition(.opacity)
            } else {
                overviewCard(map, searchMatchIDs: query.isEmpty ? nil : Set(resultIDs))
                    .transition(.opacity)
            }
        }
        .id(KnowledgeMapScreenMetrics.mapSectionID)
    }

    private func summaryCard(_ map: KnowledgeMapContent) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                CardTitleLine(title: map.hasLearnerData ? "Where you are" : "How to read it", isSample: screen.isShowingSampleData)
                Text(summaryLine(map))
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                KnowledgeMapLegend(map: map)
                if screen.isShowingSampleData {
                    SampleDataFootnote("Example skills and states. Yours come from Cognify's maths map and your placement test.")
                }
            }
        }
    }

    /// "31 skills on your route, from Class 8 to BE semester 1, with 26 links between them. Your route: …".
    private func summaryLine(_ map: KnowledgeMapContent) -> String {
        let skills = map.visibleSkillIDs.compactMap { map.skill(withID: $0) }
        var line = map.scope == .route ? "\(KnowledgeMapLegend.skillCount(skills.count)) on your route" : KnowledgeMapLegend.skillCount(skills.count)
        if let lowest = skills.min(by: { $0.grade < $1.grade }), let highest = skills.max(by: { $0.grade < $1.grade }) {
            line += lowest.grade == highest.grade ? ", all \(lowest.gradeLabel)" : ", from \(lowest.gradeLabel) to \(highest.gradeLabel)"
        }
        line += map.visibleEdges.count == 1 ? ", with 1 link between them." : ", with \(map.visibleEdges.count.formatted()) links between them."
        if let routeName = screen.learner?.student?.routeName {
            line += " Your route: \(routeName)."
        }
        return line
    }

    /// Search on the left, the two switches on the right; in a narrow window
    /// the search takes its own line (the switches never truncate).
    private func controls(_ map: KnowledgeMapContent, resultIDs: [String]) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                searchField(map, resultIDs: resultIDs)
                    .frame(minWidth: 200, idealWidth: 260, maxWidth: 300)
                Spacer(minLength: 0)
                switches(map)
            }
            VStack(alignment: .leading, spacing: 10) {
                searchField(map, resultIDs: resultIDs)
                HStack(spacing: 10) {
                    switches(map)
                }
            }
        }
    }

    private func searchField(_ map: KnowledgeMapContent, resultIDs: [String]) -> some View {
        KnowledgeMapSearchField(
            text: $viewState.searchText,
            drawsAsStandIn: drawsSearchFieldAsStandIn,
            onSubmit: { if let first = resultIDs.first { open(first, in: map) } }
        )
    }

    @ViewBuilder
    private func switches(_ map: KnowledgeMapContent) -> some View {
        KnowledgeMapChoiceSwitch(
            accessibilityTitle: "Which skills",
            choices: [
                .init(
                    value: KnowledgeMapScope.route,
                    title: "My route",
                    systemImageName: "point.topleft.down.to.point.bottomright.curvepath",
                    isEnabled: map.canShowRouteOnly,
                    unavailableReason: map.canShowRouteOnly ? nil : "Once you've picked your route"
                ),
                .init(value: KnowledgeMapScope.everything, title: "Everything", systemImageName: "square.grid.3x3"),
            ],
            selection: Binding(get: { map.scope }, set: { newScope in withAnimation(.easeInOut(duration: 0.18)) { viewState.scope = newScope } })
        )
        .fixedSize()
        KnowledgeMapChoiceSwitch(
            accessibilityTitle: "Show as",
            choices: [
                .init(value: KnowledgeMapViewState.DisplayMode.map, title: "Map", systemImageName: "circle.grid.3x3"),
                .init(value: KnowledgeMapViewState.DisplayMode.list, title: "List", systemImageName: "list.bullet"),
            ],
            selection: Binding(
                get: { viewState.zoomedClusterID == nil ? viewState.displayMode : .map },
                set: { mode in
                    withAnimation(.easeInOut(duration: 0.18)) {
                        viewState.displayMode = mode
                        viewState.zoomedClusterID = nil
                        viewState.selectedSkillID = nil
                    }
                }
            )
        )
        .fixedSize()
    }

    private func overviewCard(_ map: KnowledgeMapContent, searchMatchIDs: Set<String>?) -> some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                if map.strands.isEmpty {
                    Text("Nothing to show here yet.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                } else {
                    KnowledgeMapOverview(
                        map: map,
                        searchMatchIDs: searchMatchIDs,
                        highlightedSkillID: viewState.highlightedSkillID,
                        fixedTime: fixedTime,
                        reduceMotion: reduceMotion,
                        onOpenSkill: { open($0, in: map) },
                        onShowList: { viewState.displayMode = .list }
                    )
                }
                Text("Lines join each skill to what it builds on. Point at a skill to light its own; click it to open its cluster.")
                    .font(CognifyDesign.Typography.meta.weight(.regular))
                    .foregroundStyle(Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: A Cluster, Zoomed In

    @ViewBuilder
    private func zoomedCluster(_ clusterID: String, map: KnowledgeMapContent) -> some View {
        let selectedSkillID = viewState.selectedSkillID.flatMap { map.skill(withID: $0)?.clusterId == clusterID ? $0 : nil }
        let clusterCard = CognifyCard {
            KnowledgeMapClusterView(
                map: map,
                clusterID: clusterID,
                selectedSkillID: selectedSkillID,
                fixedTime: fixedTime,
                reduceMotion: reduceMotion,
                onOpenSkill: { open($0, in: map) },
                onBack: { closeCluster() }
            )
            .id(clusterID)
        }
        if let selectedSkillID {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: CognifyDesign.Metrics.cardSpacing) {
                    clusterCard
                        .frame(minWidth: KnowledgeMapScreenMetrics.zoomedClusterMinimumWidth, idealWidth: KnowledgeMapScreenMetrics.zoomedClusterMinimumWidth, maxWidth: .infinity)
                    detailPanel(selectedSkillID, map: map, isNarrow: true)
                        .frame(width: KnowledgeMapScreenMetrics.detailPanelWidth)
                }
                VStack(alignment: .leading, spacing: CognifyDesign.Metrics.cardSpacing) {
                    clusterCard
                    detailPanel(selectedSkillID, map: map, isNarrow: false)
                }
            }
        } else {
            clusterCard
        }
    }

    private func detailPanel(_ skillID: String, map: KnowledgeMapContent, isNarrow: Bool) -> some View {
        KnowledgeMapSkillDetailPanel(
            map: map,
            skillID: skillID,
            actions: skillActions(for: skillID, map: map),
            forecast: screen.skillForecast?.skillId == skillID ? screen.skillForecast : nil,
            isNarrow: isNarrow,
            onPractise: { actions.practise(skillID) },
            onLearn: { actions.learn(skillID) },
            onOpenSkill: { open($0, in: map) },
            onClose: { viewState.selectedSkillID = nil }
        )
        .id(skillID)
        .onAppear { actions.skillShown(skillID) }
    }

    /// Learning and practice need a ready graph and a student; practice needs questions.
    private func skillActions(for skillID: String, map: KnowledgeMapContent) -> KnowledgeMapSkillActions {
        var skillActions = KnowledgeMapSkillActions(isStartingTutorSession: screen.isStartingTutorSession)
        guard screen.graphStatus?.isReady == true else {
            let reason = "Learning and practice open once Cognify's maths map is ready."
            skillActions.learnUnavailableReason = reason
            skillActions.practiseUnavailableReason = reason
            return skillActions
        }
        guard screen.learner?.student != nil else {
            let reason = "Pick your route and take the placement test first."
            skillActions.learnUnavailableReason = reason
            skillActions.practiseUnavailableReason = reason
            return skillActions
        }
        skillActions.canLearn = true
        if (map.skill(withID: skillID)?.itemCount ?? 0) > 0 {
            skillActions.canPractise = true
        } else {
            skillActions.practiseUnavailableReason = "No practice questions for this skill yet."
        }
        return skillActions
    }

    // MARK: Opening Skills

    private func open(_ skillID: String, in map: KnowledgeMapContent) {
        guard let skill = map.skill(withID: skillID) else { return }
        withAnimation(.easeInOut(duration: 0.18)) {
            if !map.isVisible(skillID) { viewState.scope = .everything }
            viewState.zoomedClusterID = skill.clusterId
            viewState.selectedSkillID = skillID
            viewState.searchText = ""
            viewState.displayMode = .map
        }
    }

    private func closeCluster() {
        withAnimation(.easeInOut(duration: 0.18)) {
            viewState.zoomedClusterID = nil
            viewState.selectedSkillID = nil
        }
    }

    private func apply(_ request: KnowledgeMapFocusRequest?) {
        guard let request, let graph = screen.graph else { return }
        open(request.skillID, in: KnowledgeMapContent(graph: graph, learner: screen.learner, scope: viewState.scope))
    }

    // MARK: Notices

    /// The one thing standing between the student and their own map, if anything.
    @ViewBuilder
    private func statusNotice(_ map: KnowledgeMapContent) -> some View {
        let status = screen.graphStatus?.status
        let placement = screen.learner?.latestPlacement
        if status == .building || status == .unreadable || status == .missing {
            KnowledgeMapNoticeCard(
                systemImageName: "pencil.and.outline",
                tint: Palette.info,
                title: "Your map is on its way",
                message: screen.graphStatus?.message ?? "Cognify's maths map is still being written. Placement and practice open once it's ready.",
                detail: graphCountsLine(map)
            )
        } else if screen.learner?.student == nil {
            KnowledgeMapNoticeCard(
                systemImageName: "scope",
                tint: Palette.accent,
                title: "Not placed yet",
                message: "Take the placement test, about 30 questions with an I don't know button, and your map fills in: what you know, what you're ready for next, and where the gaps are.",
                actionTitle: "Take the placement test",
                actionSystemImageName: "arrow.right",
                isActionEnabled: screen.isBridgeReady,
                actionUnavailableReason: screen.isBridgeReady ? nil : "Once Cognify has started.",
                action: actions.takePlacementTest
            )
        } else if placement?.status == .inProgress, let placement {
            KnowledgeMapNoticeCard(
                systemImageName: "scope",
                tint: Palette.accent,
                title: "Your placement test is part-way through",
                message: "You've answered \(placement.answeredCount) of about \(placement.aboutTotal). Carry on and your map fills in.",
                actionTitle: "Carry on with the test",
                actionSystemImageName: "arrow.right",
                action: actions.takePlacementTest
            )
        } else if !map.hasLearnerData {
            KnowledgeMapNoticeCard(
                systemImageName: "scope",
                tint: Palette.accent,
                title: "Not placed yet",
                message: "Take the placement test, about 30 questions with an I don't know button, and your map fills in: what you know, what you're ready for next, and where the gaps are.",
                actionTitle: "Take the placement test",
                actionSystemImageName: "arrow.right",
                action: actions.takePlacementTest
            )
        }
    }

    /// "404 skills and 818 links so far" from the graph's own counts.
    private func graphCountsLine(_ map: KnowledgeMapContent?) -> String? {
        let skillCount = screen.graphStatus?.counts?.skills ?? map?.graph.skills.count
        let edgeCount = screen.graphStatus?.counts?.edges ?? map?.graph.edges.count
        guard let skillCount, skillCount > 0 else { return nil }
        switch edgeCount ?? 0 {
        case 0: return "\(KnowledgeMapLegend.skillCount(skillCount)) so far."
        case 1: return "\(KnowledgeMapLegend.skillCount(skillCount)) and 1 link so far."
        case let count: return "\(KnowledgeMapLegend.skillCount(skillCount)) and \(count.formatted()) links so far."
        }
    }

    /// No graph to draw: say why, plainly.
    @ViewBuilder
    private var noMapNotice: some View {
        let status = screen.graphStatus
        if !screen.isGraphCommandBuilt {
            KnowledgeMapNoticeCard(
                systemImageName: "hammer",
                title: "The map isn't connected yet",
                message: "This part of Cognify isn't built yet, so there's nothing to draw. Your map appears here once it is."
            )
        } else if let status {
            switch status.status {
            case .missing:
                KnowledgeMapNoticeCard(
                    systemImageName: "pencil.and.outline",
                    title: "Cognify's maths map isn't here yet",
                    message: status.message ?? "The skills and how they link are still being put together. Your map appears here once they're ready."
                )
            case .building:
                KnowledgeMapNoticeCard(
                    systemImageName: "pencil.and.outline",
                    title: "Your map is on its way",
                    message: status.message ?? "Cognify's maths map is still being written. Placement and practice open once it's ready.",
                    detail: graphCountsLine(nil),
                    isSample: screen.isShowingSampleData
                )
            case .unreadable:
                KnowledgeMapNoticeCard(
                    systemImageName: "exclamationmark.triangle",
                    tint: Palette.almost,
                    title: "Cognify couldn't read its maths map",
                    message: status.message ?? "The file is there but couldn't be read. Cognify tries again whenever you open a learning screen."
                )
            case .ready, .unrecognized:
                loadingNotice
            }
        } else {
            loadingNotice
        }
    }

    private var loadingNotice: some View {
        KnowledgeMapNoticeCard(
            systemImageName: "point.3.connected.trianglepath.dotted",
            title: "Getting your map ready",
            message: screen.isBridgeReady ? "Loading Cognify's maths map." : "Your map appears once Cognify has started.",
            showsActivity: screen.isBridgeReady,
            fixedTime: fixedTime
        )
    }
}
