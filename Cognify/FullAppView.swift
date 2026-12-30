//
//  FullAppView.swift
//  Cognify
//
//  The full Cognify window (Cognify Phase 1's shell, plan §7): the system
//  sidebar (Liquid Glass on macOS 26+) with search, then the detail pane
//  showing one destination (FullWindowNavigation):
//
//    Today · Learn · Map · Practice     the four learning screens (the
//                                       student's own data, LearningController)
//    LIBRARY                            subjects (projects, in code and storage),
//      ▸ Computer Networks              each with its chats folding under it and
//          chats… / New Chat in …       a "New Chat in …" row; the row opens the
//      New Subject…                     subject's page (ProjectPageView)
//    CHATS                              the chats outside a subject
//    ⚙ Settings                         at the bottom
//
//  The conversation is the same one the expanded island shows (the same
//  chat rows and conversation view), so both always show the one active
//  chat. In the window, replies are set in the tutor's prose (New York
//  15/22); the island keeps SF Pro.
//
//  Toolbar, on the conversation: the chat's name as the title, the model
//  menu, the Quick Step Guide toggle (when the chat has a guide), the
//  canvas menu, and a menu with Rename, Show Screenshots, Move to Subject
//  and Move to Trash. Rows have the same actions in their context menu.
//
//  The guide is an inspector column on the right. It opens by itself when a
//  new guide appears; hiding it is remembered until the next new guide.
//
//  Learning (docs/learning-protocol.md): the four screens read the
//  coordinator's LearningController. Its full-window flows (track setup, the
//  placement test and its result, a review session) are drawn over the whole
//  window by LearningFlowHost; while one is up, everything under it (the
//  sidebar, the screen, the toolbar) is switched off, so no shortcut or
//  click reaches past it. A learning action can ask the window for a screen
//  (`learning.windowRequest`), followed once each, also when it was made
//  before the window existed. A tutor session's chat shows on Learn, not as
//  a plain conversation: a board Claude opens there stays beside the
//  session, and so does the session's Quick Step Guide (the inspector).
//

import AppKit
import SwiftUI

struct FullAppView: View {
    /// Observed directly, so the canvas pane follows the canvas opening and closing.
    @ObservedObject private var canvasSession: CanvasSession
    /// Observed directly, so the sidebar and the subject page follow projects, materials and prep.
    @ObservedObject private var projectsSession: ProjectsSession
    @ObservedObject var companionCoordinator: CompanionCoordinator
    /// Which destination the detail pane shows (owned by the window's controller).
    @ObservedObject var navigation: FullWindowNavigation
    let onOpenSettings: () -> Void

    init(companionCoordinator: CompanionCoordinator, navigation: FullWindowNavigation, onOpenSettings: @escaping () -> Void) {
        self.companionCoordinator = companionCoordinator
        self.navigation = navigation
        self.onOpenSettings = onOpenSettings
        _canvasSession = ObservedObject(wrappedValue: companionCoordinator.canvasSession)
        _projectsSession = ObservedObject(wrappedValue: companionCoordinator.projectsSession)
    }

    /// The learning state, observed through its own properties (it's @Observable).
    private var learning: LearningController { companionCoordinator.learning }

    @State private var searchText = ""
    @State private var draft = ""
    @State private var chatBeingRenamed: CompanionChatSummary?
    @State private var renameText = ""
    @State private var chatPendingDeletion: CompanionChatSummary?
    @State private var isGuideInspectorShown = true
    /// The canvas beside the chat, while one is open (the toolbar's canvas menu hides it).
    @State private var isCanvasShown = true
    /// "Teach on the Board": the board fills the window (full screen, no
    /// sidebar, no chat), with only the composer as a slim bar at the foot:
    /// hold the talk key to ask, or type.
    @State private var isTeachingOnBoard = false
    @State private var splitViewColumnVisibility: NavigationSplitViewVisibility = .all
    @State private var isCreatingProject = false
    @State private var newProjectName = ""
    /// Subjects whose chats are folded away in the sidebar (remembered across launches).
    @AppStorage("collapsedSidebarProjectIDs") private var collapsedProjectIDsStorage = ""

    /// Models the menu offers (Claude Code aliases).
    static let modelChoices: [(alias: String, name: String)] = [("sonnet", "Sonnet"), ("opus", "Opus"), ("haiku", "Haiku")]

    var body: some View {
        splitViewWithLearningFlows
        .preferredColorScheme(.dark)
        // Violet, the one accent, for every control in the window. The
        // AccentColor asset does the same for AppKit's parts (alerts, open
        // panels, focus rings, text selection); this keeps SwiftUI's own
        // controls on the token rather than on whatever the asset compiles to.
        .tint(CognifyDesign.Palette.accent)
        // A citation anywhere in the window (a reply's chip, a guide answer's link) opens from the chat's subject.
        .opensMaterialCitations { [companionCoordinator] citation in
            companionCoordinator.projectsSession.openCitation(citation, inProject: companionCoordinator.activeChatSummary?.projectId)
        }
        // A notification or the island's prep chip asked for a subject's page.
        // Then a page restored from the last launch is checked: the window is
        // created on its first show, usually after the subjects have loaded,
        // so the change handlers below would never see a subject that's gone.
        .onAppear {
            showRequestedProjectPage()
            leaveProjectPageIfItsSubjectIsGone()
            // A screen asked for before this window existed (a widget link or
            // a Shortcut that launched Cognify, a session started from Siri):
            // onChange below only hears the requests made after it appears.
            follow(learning.windowRequest)
        }
        .onChange(of: projectsSession.requestedProjectPageID) { _, _ in showRequestedProjectPage() }
        // The subjects arrived (the window opened before the bridge was ready;
        // also when the user has no subjects at all, where the list stays empty).
        .onChange(of: projectsSession.hasLoadedProjects) { _, _ in leaveProjectPageIfItsSubjectIsGone() }
        // The chat changed from elsewhere (the island, a new chat): the window
        // shows it. Not the first chat arriving at launch (none → one), which
        // would pull the window off the screen it reopened on.
        .onChange(of: companionCoordinator.activeChatSessionID) { previousSessionID, newSessionID in
            guard previousSessionID != nil, newSessionID != nil else { return }
            // A running tutor session's chat is shown on Learn, with its practice card.
            if let newSessionID, learning.tutorSessionShownOnLearn?.chatSessionId == newSessionID {
                navigation.show(.learn)
            } else {
                navigation.showConversation()
            }
        }
        // Claude opened a board, or the user reopened one: it shows beside the
        // chat, so a window on screen goes to the conversation (hidden, the
        // island shows the board instead). A tutor session's board shows
        // beside the session on Learn, so the window goes there instead: the
        // conversation would lose the session's header and plan.
        .onReceive(canvasSession.revealRequests) { _ in
            isCanvasShown = true
            guard companionCoordinator.isFullWindowVisible else { return }
            if isActiveChatsTutorSessionRunning {
                navigation.show(.learn)
            } else {
                navigation.showConversation()
            }
        }
        // A subject that's gone (its folder moved away) has no page to show.
        .onChange(of: projectsSession.projects.map(\.projectId)) { _, _ in leaveProjectPageIfItsSubjectIsGone() }
        // A new guide shows the inspector again, wherever the window is: set
        // here, not on the conversation, which isn't in the view tree while
        // Today or a subject's page shows, so a guide made meanwhile was missed.
        .onChange(of: companionCoordinator.activeChatGuide?.id) { _, newGuideID in
            if newGuideID != nil { isGuideInspectorShown = true }
        }
        .alert("Rename chat", isPresented: isRenaming) {
            TextField("Name", text: $renameText)
            Button("Rename") {
                if let chatBeingRenamed {
                    Task { await companionCoordinator.renameChat(sessionID: chatBeingRenamed.sessionId, to: renameText) }
                }
                chatBeingRenamed = nil
            }
            Button("Cancel", role: .cancel) { chatBeingRenamed = nil }
        } message: {
            Text("The chat's folder in Documents › Cognify takes the new name too.")
        }
        .confirmationDialog(
            "Move “\(chatPendingDeletion?.displayTitle ?? "")” to the Trash?",
            isPresented: isConfirmingDeletion,
            titleVisibility: .visible
        ) {
            Button("Move to Trash", role: .destructive) {
                if let chatPendingDeletion {
                    Task { await companionCoordinator.deleteChat(sessionID: chatPendingDeletion.sessionId) }
                }
                chatPendingDeletion = nil
            }
            Button("Cancel", role: .cancel) { chatPendingDeletion = nil }
        } message: {
            Text("Its messages and screenshots go to the Trash, so you can still get them back from there.")
        }
    }

    /// On a subject's page, the new chat goes in that subject.
    private func startNewChatFromToolbar() {
        createNewChatThenShowIt(inProject: navigation.shownProjectPageID)
    }

    // Switching chats from the window: the chat first, then the conversation.
    // Showing the conversation counts the window's active chat as read at
    // once, so showing it first marked the chat being left as read, even when
    // the user had never seen its reply (they were on Today when it came).

    private func openChatThenShowIt(_ sessionID: String) {
        Task {
            await companionCoordinator.openChat(sessionID: sessionID)
            navigation.showConversation()
        }
    }

    private func createNewChatThenShowIt(inProject projectID: String? = nil) {
        Task {
            await companionCoordinator.createNewChat(inProject: projectID)
            navigation.showConversation()
        }
    }

    // MARK: - Detail

    /// The selected destination. Screens cross-fade (FullWindowNavigation
    /// animates the change); two subjects' pages are one view with another
    /// project, so it isn't rebuilt between them.
    /// The sidebar and the detail pane, with learning's full-window flows over both.
    private var splitViewWithLearningFlows: some View {
        NavigationSplitView(columnVisibility: $splitViewColumnVisibility) {
            sidebar
                .searchable(text: $searchText, placement: .sidebar, prompt: "Search")
                .toolbar {
                    ToolbarItem {
                        Button(action: startNewChatFromToolbar) {
                            Label("New Chat", systemImage: "square.and.pencil")
                        }
                        .help(projectsSession.project(withID: navigation.shownProjectPageID).map { "New chat in \($0.name)" } ?? "New chat")
                        .disabled(isCoveredByLearningFlow)
                    }
                }
                // Wide enough for a row's name, time and thumbnail side by side.
                .navigationSplitViewColumnWidth(min: 270, ideal: 300, max: 400)
                .coveredByLearningFlow(isCoveredByLearningFlow)
        } detail: {
            detailPane
                .coveredByLearningFlow(isCoveredByLearningFlow)
        }
        // Learning's full-window flows cover the sidebar and the screen beneath.
        .overlay {
            if let presentedFlow = learning.presentedFlow {
                LearningFlowHost(learning: learning)
                    .id(presentedFlow)
                    .transition(.opacity)
            }
        }
        .animation(FullWindowNavigation.destinationChangeAnimation, value: learning.presentedFlow)
        .onChange(of: isCoveredByLearningFlow) { _, isCovered in
            if isCovered { giveUpTheKeyboard() }
        }
        .onChange(of: learning.windowRequest) { _, request in follow(request) }
    }

    /// A learning flow is drawn over the window: what's under it takes no clicks or keys.
    private var isCoveredByLearningFlow: Bool { learning.presentedFlow != nil }

    /// A text field or the maths field (a web view) keeps the keyboard under
    /// the overlay unless it's taken away, and Return would still reach it.
    /// Done as the flow appears, before its own field asks for the keyboard;
    /// only in this window (Settings may be the key window).
    private func giveUpTheKeyboard() {
        guard let window = NSApp.windows.first(where: { $0.frameAutosaveName == FullAppWindowController.windowFrameAutosaveName }),
              window.firstResponder is NSView else { return }
        window.makeFirstResponder(nil)
    }

    /// Whether the active chat is a running tutor session: Learn shows it, with its board and guide.
    private var isActiveChatsTutorSessionRunning: Bool {
        guard let tutor = learning.tutorSessionShownOnLearn else { return false }
        return tutor.chatSessionId == companionCoordinator.activeChatSessionID
    }

    private var detailPane: some View {
        ZStack {
            destinationView
                .id(navigation.destination.screenKind)
                .transition(.opacity)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(CognifyDesign.Palette.windowBackground)
    }

    @ViewBuilder
    private var destinationView: some View {
        switch navigation.destination {
        case .today:
            TodayView(learning: learning)
                .navigationTitle("Today")
        case .learn:
            LearnView(
                learning: learning,
                companionCoordinator: companionCoordinator,
                onStartChat: { createNewChatThenShowIt() },
                pushToTalkKeyName: companionCoordinator.pushToTalkKey.nameInText
            )
            .navigationTitle("Learn")
            // A guide Claude makes during a session shows beside it, as on the conversation.
            .toolbar {
                if isActiveChatsTutorSessionRunning {
                    ToolbarItem(placement: .primaryAction) { guideToggle.disabled(isCoveredByLearningFlow) }
                }
            }
            .inspector(isPresented: learnGuideInspectorBinding) {
                guideInspector
                    .inspectorColumnWidth(min: 260, ideal: 300, max: 380)
            }
        case .map:
            KnowledgeMapView(learning: learning)
                .navigationTitle("Map")
        case .practice:
            PracticeView(learning: learning)
                .navigationTitle("Practice")
        case .subject(let projectID):
            ProjectPageView(
                projectsSession: projectsSession,
                companionCoordinator: companionCoordinator,
                projectID: projectID,
                onShowConversation: { navigation.showConversation() }
            )
            .navigationTitle(projectsSession.project(withID: projectID)?.name ?? "Subject")
        case .conversation:
            conversationDetail
                .navigationTitle(companionCoordinator.activeChatSummary?.displayTitle ?? "Cognify")
                // Each item is switched off under a learning flow itself: the
                // toolbar sits above the flow's overlay, out of its reach.
                .toolbar {
                    ToolbarItem(placement: .primaryAction) { signInSwitch.disabled(isCoveredByLearningFlow) }
                    ToolbarItem(placement: .primaryAction) { modelMenu.disabled(isCoveredByLearningFlow) }
                    ToolbarItem(placement: .primaryAction) { chatActionsMenu.disabled(isCoveredByLearningFlow) }
                    ToolbarItem(placement: .primaryAction) {
                        Button { setTeachingOnBoard(!isTeachingOnBoard) } label: {
                            Label(isTeachingOnBoard ? "Leave Board" : "Teach on the Board",
                                  systemImage: isTeachingOnBoard ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
                        }
                        .help(isTeachingOnBoard ? "Leave the board" : "Teach on the Board: the board full screen, hold the talk key to ask")
                        .disabled(isCoveredByLearningFlow)
                    }
                    ToolbarItem(placement: .primaryAction) { canvasMenu.disabled(isCoveredByLearningFlow) }
                    ToolbarItem(placement: .primaryAction) { guideToggle.disabled(isCoveredByLearningFlow) }
                }
                .inspector(isPresented: guideInspectorBinding) {
                    guideInspector
                        .inspectorColumnWidth(min: 260, ideal: 300, max: 380)
                }
        }
    }

    /// A screen a learning action asked for, once per request: a window shown
    /// again later (or rebuilt) doesn't go back to where an old request took it.
    private func follow(_ request: LearningWindowRequest?) {
        guard let request, navigation.takeLearningRequest(request.id) else { return }
        showLearningScreen(request.screen)
    }

    /// Map and Practice take the skill from `learning.windowRequest`
    /// themselves (they're showing it when they read it).
    private func showLearningScreen(_ screen: LearningWindowScreen) {
        switch screen {
        case .today: navigation.show(.today)
        case .learn: navigation.show(.learn)
        case .map: navigation.show(.map)
        case .practice: navigation.show(.practice)
        case .conversation: navigation.showConversation()
        }
    }

    // MARK: - Sidebar

    private var searchQuery: String { searchText.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func chatMatchesSearch(_ chat: CompanionChatSummary) -> Bool {
        searchQuery.isEmpty
            || chat.displayTitle.localizedCaseInsensitiveContains(searchQuery)
            || (chat.previewText?.localizedCaseInsensitiveContains(searchQuery) ?? false)
    }

    /// Chats in no subject (or in one this app doesn't know, which can't be shown under it).
    private var ungroupedChats: [CompanionChatSummary] {
        let knownProjectIDs = Set(projectsSession.projects.map(\.projectId))
        return companionCoordinator.chatSummaries.filter { chat in
            guard let projectId = chat.projectId, knownProjectIDs.contains(projectId) else { return chatMatchesSearch(chat) }
            return false
        }
    }

    private func chats(inProject projectID: String) -> [CompanionChatSummary] {
        companionCoordinator.chatSummaries.filter { $0.projectId == projectID && chatMatchesSearch($0) }
    }

    /// While searching, a subject shows when its name or one of its chats matches.
    private var visibleProjects: [ProjectSummary] {
        guard !searchQuery.isEmpty else { return projectsSession.projects }
        return projectsSession.projects.filter { project in
            project.name.localizedCaseInsensitiveContains(searchQuery) || !chats(inProject: project.projectId).isEmpty
        }
    }

    private var collapsedProjectIDs: Set<String> {
        Set(collapsedProjectIDsStorage.split(separator: ",").map(String.init))
    }

    /// Searching unfolds every subject, so matches are never hidden.
    private func isProjectExpanded(_ projectID: String) -> Bool {
        !searchQuery.isEmpty || !collapsedProjectIDs.contains(projectID)
    }

    private func setProject(_ projectID: String, expanded isExpanded: Bool) {
        var projectIDs = collapsedProjectIDs
        if isExpanded { projectIDs.remove(projectID) } else { projectIDs.insert(projectID) }
        collapsedProjectIDsStorage = projectIDs.sorted().joined(separator: ",")
    }

    private func expandProject(_ projectID: String) { setProject(projectID, expanded: true) }

    /// A sidebar List, so the system keeps the rows inside the (floating,
    /// rounded) sidebar's margins; the rows draw their own selection.
    /// Searching hides the four screens: the results are chats and subjects.
    private var sidebar: some View {
        List {
            if searchQuery.isEmpty {
                Section {
                    ForEach(FullWindowDestination.screens, id: \.self) { screen in
                        SidebarDestinationRow(destination: screen, isSelected: navigation.destination == screen) {
                            navigation.show(screen)
                        }
                        .sidebarRowChrome()
                    }
                }
            }
            if !visibleProjects.isEmpty || searchQuery.isEmpty {
                Section {
                    ForEach(visibleProjects) { project in
                        projectRows(project)
                    }
                    if searchQuery.isEmpty {
                        SidebarActionRow(title: "New Subject…", systemImageName: "folder.badge.plus") {
                            newProjectName = ""
                            isCreatingProject = true
                        }
                        .sidebarRowChrome()
                    }
                } header: {
                    SidebarSectionHeader("Library")
                }
            }
            chatsSection
        }
        .listStyle(.sidebar)
        .alert("New subject", isPresented: $isCreatingProject) {
            TextField("Name", text: $newProjectName)
            Button("Create") {
                let projectName = newProjectName
                Task {
                    if let createdProject = await projectsSession.createProject(named: projectName) {
                        expandProject(createdProject.projectId)
                        navigation.showSubject(projectID: createdProject.projectId)
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("A subject groups chats and holds what Cognify should know for them: instructions, and materials like textbooks, slides and notes.")
        }
        .safeAreaInset(edge: .bottom) {
            SidebarSettingsButton(action: onOpenSettings)
                .padding(.horizontal, FullWindowSidebarMetrics.rowEdgeInset)
                .padding(.vertical, 10)
        }
    }

    /// The chats that aren't in a subject.
    private var chatsSection: some View {
        Section {
            ForEach(ungroupedChats) { chat in
                chatRow(chat)
            }
            if ungroupedChats.isEmpty {
                SidebarEmptySectionText(emptyChatsText)
                    .sidebarRowChrome()
            }
        } header: {
            SidebarSectionHeader("Chats")
        }
    }

    private var emptyChatsText: String {
        if !searchQuery.isEmpty { return visibleProjects.isEmpty ? "No matches" : "No other matches" }
        if companionCoordinator.chatSummaries.isEmpty {
            return "No chats yet. Hold \(companionCoordinator.pushToTalkKey.nameInText) and talk, or start one with New Chat."
        }
        return "Chats that aren't in a subject show here."
    }

    /// A subject's row, then (unfolded) its chats and "New Chat in …".
    @ViewBuilder
    private func projectRows(_ project: ProjectSummary) -> some View {
        let isExpanded = isProjectExpanded(project.projectId)
        ProjectSidebarRow(
            project: project,
            isSelected: navigation.shownProjectPageID == project.projectId,
            isExpanded: isExpanded,
            isPreparing: projectsSession.unfinishedPrepJobs(inProject: project.projectId).contains { $0.status.isRunning },
            needsApproval: projectsSession.unfinishedPrepJobs(inProject: project.projectId).contains { $0.status == .awaitingApproval },
            onOpen: { navigation.showSubject(projectID: project.projectId) },
            onToggleExpanded: { setProject(project.projectId, expanded: !isExpanded) }
        )
        .contextMenu { projectActions(for: project) }
        .sidebarRowChrome()
        if isExpanded {
            ForEach(chats(inProject: project.projectId)) { chat in
                chatRow(chat, isInProject: true)
            }
            if searchQuery.isEmpty {
                SidebarActionRow(title: "New Chat in \(project.name)", systemImageName: "plus", isIndented: true) {
                    createNewChatThenShowIt(inProject: project.projectId)
                }
                .sidebarRowChrome()
            }
        }
    }

    private func chatRow(_ chat: CompanionChatSummary, isInProject: Bool = false) -> some View {
        ChatRowView(
            chat: chat,
            density: .sidebar,
            isSelected: navigation.isShowingConversation && chat.sessionId == companionCoordinator.activeChatSessionID,
            onSelect: { openChatThenShowIt(chat.sessionId) }
        )
        .padding(.leading, isInProject ? 14 : 0)
        .contextMenu { chatActions(for: chat) }
        .sidebarRowChrome()
    }

    @ViewBuilder
    private func projectActions(for project: ProjectSummary) -> some View {
        Button("Open Subject") { navigation.showSubject(projectID: project.projectId) }
        Button("New Chat in Subject") { createNewChatThenShowIt(inProject: project.projectId) }
        Divider()
        Button("Show in Finder") {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: project.folderPath)])
        }
    }

    /// Moves a chat into a subject, or out of the one it's in.
    @ViewBuilder
    private func moveToProjectMenu(for chat: CompanionChatSummary) -> some View {
        Menu("Move to Subject") {
            ForEach(projectsSession.projects) { project in
                Button(project.name) {
                    expandProject(project.projectId)
                    Task { await projectsSession.moveChat(chat.sessionId, toProject: project.projectId) }
                }
                .disabled(chat.projectId == project.projectId)
            }
            if projectsSession.projects.isEmpty {
                Button("No subjects yet") {}.disabled(true)
            }
            if chat.projectId != nil {
                Divider()
                Button("Remove from Subject") {
                    Task { await projectsSession.moveChat(chat.sessionId, toProject: nil) }
                }
            }
        }
    }

    private func showRequestedProjectPage() {
        guard let requestedProjectPageID = projectsSession.requestedProjectPageID else { return }
        projectsSession.requestedProjectPageID = nil
        expandProject(requestedProjectPageID)
        navigation.showSubject(projectID: requestedProjectPageID)
    }

    /// A subject's page whose subject is gone (its folder moved away, or a
    /// page restored from the last launch) gives way to the conversation, but
    /// only once the subjects have loaded: before the bridge is ready the
    /// list is empty for every subject.
    private func leaveProjectPageIfItsSubjectIsGone() {
        guard projectsSession.hasLoadedProjects,
              let shownProjectPageID = navigation.shownProjectPageID,
              projectsSession.project(withID: shownProjectPageID) == nil else { return }
        navigation.showConversation()
    }

    @ViewBuilder
    private func chatActions(for chat: CompanionChatSummary) -> some View {
        Button("Rename…") {
            renameText = chat.displayTitle
            chatBeingRenamed = chat
        }
        Button("Show Screenshots in Finder") {
            let screenshotsFolderURL = URL(fileURLWithPath: chat.folderPath).appendingPathComponent("screenshots")
            let folderToShow = FileManager.default.fileExists(atPath: screenshotsFolderURL.path) ? screenshotsFolderURL : URL(fileURLWithPath: chat.folderPath)
            NSWorkspace.shared.activateFileViewerSelecting([folderToShow])
        }
        moveToProjectMenu(for: chat)
        Divider()
        Button("Move to Trash…", role: .destructive) { chatPendingDeletion = chat }
    }

    private var isRenaming: Binding<Bool> {
        Binding(get: { chatBeingRenamed != nil }, set: { if !$0 { chatBeingRenamed = nil } })
    }

    private var isConfirmingDeletion: Binding<Bool> {
        Binding(get: { chatPendingDeletion != nil }, set: { if !$0 { chatPendingDeletion = nil } })
    }

    // MARK: - Conversation

    /// The right pane: the conversation, and the open canvas beside it.
    /// (The pane is a container: Phase 6 and 7 add lessons and lectures here.)
    @ViewBuilder
    private var conversationDetail: some View {
        if isTeachingOnBoard {
            teachingBoardDetail
        } else {
            conversationAndCanvasDetail
        }
    }

    /// Teach on the Board: the board edge to edge, what's being said as a
    /// quiet caption, and the composer as a slim bar (hold the talk key, or type).
    private var teachingBoardDetail: some View {
        VStack(spacing: 0) {
            ZStack(alignment: .topTrailing) {
                if let activeCanvas = canvasSession.activeCanvas, !activeCanvas.isLive {
                    CanvasPaneView(canvasSession: companionCoordinator.canvasSession, surfaceKind: .windowPane)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    VStack(spacing: 10) {
                        Image(systemName: "scribble.variable")
                            .font(.system(size: 34, weight: .light))
                            .foregroundStyle(CognifyDesign.Palette.accent)
                        Text("The board is ready")
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                        Text("Hold \(companionCoordinator.pushToTalkKey.nameInText) and ask for a topic. Cognify teaches it here, drawing as it talks.")
                            .font(.system(size: 14))
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: 420)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                Button { setTeachingOnBoard(false) } label: {
                    Label("Leave Board", systemImage: "arrow.down.right.and.arrow.up.left")
                        .font(.system(size: 12, weight: .semibold))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(Capsule().fill(CognifyDesign.Palette.surface2))
                        .overlay(Capsule().strokeBorder(Color.white.opacity(0.14), lineWidth: 1))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                }
                .buttonStyle(.plain)
                .pointingHandCursorOnHover()
                .accessibilityLabel("Leave the board and show the chat again")
                .padding(16)
            }
            .padding(.horizontal, 14)
            .padding(.top, 8)

            if companionCoordinator.isReplyInProgress, !companionCoordinator.streamingReplyText.isEmpty {
                Text(Self.captionTail(of: companionCoordinator.streamingReplyText))
                    .font(.system(size: 14))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 760)
                    .padding(.top, 8)
                    .transition(.opacity)
            }

            ConversationComposer(companionCoordinator: companionCoordinator, draft: $draft, showsLessonControls: true)
                .frame(maxWidth: 720)
                .padding(.horizontal, 24)
                .padding(.vertical, 10)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(CognifyDesign.Palette.contentBlack)
        .environment(\.colorScheme, .dark)
    }

    /// The end of what's being said, cut at a word: the caption under the board.
    private static func captionTail(of text: String) -> String {
        let flattened = text.split(whereSeparator: \.isNewline).joined(separator: " ")
        guard flattened.count > 180 else { return flattened }
        let tail = flattened.suffix(180)
        if let firstSpace = tail.firstIndex(of: " ") { return "…" + tail[tail.index(after: firstSpace)...] }
        return "…" + tail
    }

    /// Into or out of Teach on the Board: the sidebar folds away, a board
    /// opens if none is, and the window goes full screen (and back).
    private func setTeachingOnBoard(_ isOn: Bool) {
        isTeachingOnBoard = isOn
        isCanvasShown = true
        splitViewColumnVisibility = isOn ? .detailOnly : .all
        if isOn, canvasSession.activeCanvas == nil || canvasSession.activeCanvas?.isLive == true {
            Task { await canvasSession.newBoard() }
        }
        guard let window = NSApp.keyWindow ?? NSApp.mainWindow else { return }
        if window.styleMask.contains(.fullScreen) != isOn { window.toggleFullScreen(nil) }
    }

    private var conversationAndCanvasDetail: some View {
        HStack(spacing: 0) {
            conversationColumn
                .frame(minWidth: isShowingCanvas ? 340 : nil, idealWidth: isShowingCanvas ? 400 : nil, maxWidth: isShowingCanvas ? 440 : .infinity)
            if isShowingCanvas {
                CanvasPaneView(canvasSession: companionCoordinator.canvasSession, surfaceKind: .windowPane)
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
    }

    private var isShowingCanvas: Bool {
        isCanvasShown && (canvasSession.activeCanvas.map { !$0.isLive } ?? false)
    }

    /// Messages in a readable column (like a page), the composer under them.
    /// Replies here are set as the tutor's prose (New York 15 on a 22 pt
    /// line, spec "Type"); the island's conversation keeps SF Pro.
    private var conversationColumn: some View {
        VStack(spacing: 0) {
            ConversationMessageList(companionCoordinator: companionCoordinator, horizontalPadding: isShowingCanvas ? 20 : 32)
                .environment(\.markdownProseStyle, .tutorProse)
                .frame(maxWidth: Self.conversationColumnMaximumWidth)
            ConversationComposer(companionCoordinator: companionCoordinator, draft: $draft, showsLessonControls: true)
                .frame(maxWidth: Self.conversationColumnMaximumWidth - 40)
                .padding(.horizontal, isShowingCanvas ? 14 : 24)
                .padding(.bottom, 10)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    /// About 80 characters of New York 15 per line once the padding is off:
    /// a comfortable measure for reading prose (narrower than the 820 pt the
    /// SF Pro replies had, because the serif runs wider).
    static let conversationColumnMaximumWidth: CGFloat = 760

    // MARK: - Canvas

    /// New board, the chat's canvases, show or hide the open one.
    private var canvasMenu: some View {
        Menu {
            Button(isTeachingOnBoard ? "Leave Board" : "Teach on the Board (Full Screen)") { setTeachingOnBoard(!isTeachingOnBoard) }
            Divider()
            Button("New Board") { Task { await canvasSession.newBoard() } }
            if !canvasSession.canvasList.isEmpty {
                Divider()
                ForEach(canvasSession.canvasList) { canvas in
                    Button("\(canvas.number). \(canvas.title)") {
                        isCanvasShown = true
                        Task { await canvasSession.openCanvas(number: canvas.number) }
                    }
                }
            }
            if canvasSession.activeCanvas != nil {
                Divider()
                Button(isCanvasShown ? "Hide Canvas" : "Show Canvas") { isCanvasShown.toggle() }
                Button("Close Canvas") { canvasSession.closeCanvas() }
            }
        } label: {
            Label("Canvas", systemImage: "scribble.variable")
        }
        .help("Canvas: draw, or open one of this chat's drawings")
    }

    // MARK: - Quick Step Guide

    /// Shown only while the chat has a guide.
    private var guideInspectorBinding: Binding<Bool> {
        Binding(
            get: { isGuideInspectorShown && companionCoordinator.activeChatGuide != nil },
            set: { isGuideInspectorShown = $0 }
        )
    }

    /// On Learn, only while the session runs (the start page and the summary have no chat to guide).
    private var learnGuideInspectorBinding: Binding<Bool> {
        Binding(
            get: { isGuideInspectorShown && companionCoordinator.activeChatGuide != nil && isActiveChatsTutorSessionRunning },
            set: { isGuideInspectorShown = $0 }
        )
    }

    @ViewBuilder
    private var guideInspector: some View {
        if let guide = companionCoordinator.activeChatGuide {
            QuickStepGuideCard(
                companionCoordinator: companionCoordinator,
                guide: guide,
                style: .inspector,
                onDetach: { _ in companionCoordinator.floatGuide(followingMouse: false) }
            )
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .padding(.top, 6)
                .environment(\.colorScheme, .dark)
        }
    }

    @ViewBuilder
    private var guideToggle: some View {
        if let guide = companionCoordinator.activeChatGuide {
            Button(action: { isGuideInspectorShown.toggle() }) {
                Label("Quick Step Guide", systemImage: "checklist")
            }
            .help(isGuideInspectorShown ? "Hide the guide" : "Show the guide: \(guide.title)")
        }
    }

    // MARK: - Toolbar

    private var modelMenu: some View {
        Picker("Model", selection: Binding(
            get: { companionCoordinator.selectedModelAlias },
            set: { companionCoordinator.selectModel($0) }
        )) {
            ForEach(Self.modelChoices, id: \.alias) { modelChoice in
                Text(modelChoice.name).tag(modelChoice.alias)
            }
        }
        .pickerStyle(.menu)
        .help("The Claude model for replies")
    }

    /// Terminal | API: how this chat's Claude signs in (the terminal login, or
    /// .env's API key). Same instructions either way; switching starts the
    /// chat's session again, carrying on the same conversation.
    private var signInSwitch: some View {
        Picker("Sign-in", selection: Binding(
            get: { companionCoordinator.activeChatSignIn ?? "api_key" },
            set: { companionCoordinator.setActiveChatSignIn($0) }
        )) {
            Text("Terminal").tag("subscription")
            Text("API").tag("api_key")
        }
        .pickerStyle(.segmented)
        .fixedSize()
        .disabled(companionCoordinator.activeChatSignIn == nil)
        .help("How this chat's Claude signs in: Terminal uses your Claude Code login, API uses the key in .env. Same instructions either way.")
        .task(id: companionCoordinator.activeChatSessionID) { await companionCoordinator.refreshActiveChatSignIn() }
    }

    @ViewBuilder
    private var chatActionsMenu: some View {
        if let activeChat = companionCoordinator.activeChatSummary {
            Menu {
                chatActions(for: activeChat)
            } label: {
                Label("Chat", systemImage: "ellipsis.circle")
            }
            .help("Rename, show screenshots, or delete this chat")
        }
    }
}

// MARK: - Under a Learning Flow

private extension View {
    /// Under a flow's overlay: no clicks, no shortcuts (Return, Esc, the
    /// arrow keys) and nothing for VoiceOver, which would otherwise read the
    /// covered screen beside the flow.
    func coveredByLearningFlow(_ isCovered: Bool) -> some View {
        self
            .disabled(isCovered)
            .accessibilityHidden(isCovered)
    }
}

// MARK: - Sidebar List Chrome

private extension View {
    /// The sidebar's row insets and clear background (the rows draw their own
    /// selection; they're in FullWindowSidebarRows.swift). The negative
    /// sides take each row out to the search field's edges (with zero, its
    /// selection sat 6 pt inside them; FullWindowSidebarMetrics has the numbers).
    func sidebarRowChrome() -> some View {
        let outset = -FullWindowSidebarMetrics.rowOutsetFromListCell
        return self
            .listRowInsets(EdgeInsets(top: 1, leading: outset, bottom: 1, trailing: outset))
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}
