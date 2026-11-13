//
//  FullAppView.swift
//  Cognify
//
//  The full Cognify window: the system sidebar (Liquid Glass on macOS 26)
//  with every chat, and the active chat on near-black. Same chat rows and
//  the same conversation view as the expanded island, so both always show
//  the same active chat.
//
//  Toolbar: the chat's name as the title, the model menu, the Quick Step
//  Guide toggle (when the chat has a guide), and a menu with Rename, Show
//  Screenshots and Move to Trash. Rows have the same actions in their
//  context menu.
//
//  The guide is an inspector column on the right. It opens by itself when a
//  new guide appears; hiding it is remembered until the next new guide.
//
//  Projects (Phase 6): the sidebar has a section of projects, each with its
//  chats under it (folding away with its chevron) and a "New Chat in …" row,
//  then the chats that aren't in a project. A project's row opens its page
//  in the detail pane (ProjectPageView); a chat's context menu moves it into
//  a project or out of one.
//

import AppKit
import SwiftUI

struct FullAppView: View {
    /// Observed directly, so the canvas pane follows the canvas opening and closing.
    @ObservedObject private var canvasSession: CanvasSession
    /// Observed directly, so the sidebar and the project page follow projects, materials and prep.
    @ObservedObject private var projectsSession: ProjectsSession
    @ObservedObject var companionCoordinator: CompanionCoordinator
    let onOpenSettings: () -> Void

    init(companionCoordinator: CompanionCoordinator, onOpenSettings: @escaping () -> Void) {
        self.companionCoordinator = companionCoordinator
        self.onOpenSettings = onOpenSettings
        _canvasSession = ObservedObject(wrappedValue: companionCoordinator.canvasSession)
        _projectsSession = ObservedObject(wrappedValue: companionCoordinator.projectsSession)
    }

    @State private var searchText = ""
    @State private var draft = ""
    @State private var chatBeingRenamed: CompanionChatSummary?
    @State private var renameText = ""
    @State private var chatPendingDeletion: CompanionChatSummary?
    @State private var isGuideInspectorShown = true
    /// The canvas beside the chat, while one is open (the toolbar's canvas menu hides it).
    @State private var isCanvasShown = true
    /// The project whose page the detail pane shows instead of the conversation; nil: the conversation.
    @State private var shownProjectPageID: String?
    @State private var isCreatingProject = false
    @State private var newProjectName = ""
    /// Projects whose chats are folded away in the sidebar (remembered across launches).
    @AppStorage("collapsedSidebarProjectIDs") private var collapsedProjectIDsStorage = ""

    /// Models the menu offers (Claude Code aliases).
    static let modelChoices: [(alias: String, name: String)] = [("sonnet", "Sonnet"), ("opus", "Opus"), ("haiku", "Haiku")]

    var body: some View {
        NavigationSplitView {
            sidebar
                .searchable(text: $searchText, placement: .sidebar, prompt: "Search")
                .toolbar {
                    ToolbarItem {
                        // On a project's page, the new chat goes in that project.
                        Button(action: {
                            let projectIDForNewChat = shownProjectPageID
                            shownProjectPageID = nil
                            Task { await companionCoordinator.createNewChat(inProject: projectIDForNewChat) }
                        }) {
                            Label("New Chat", systemImage: "square.and.pencil")
                        }
                        .help(projectsSession.project(withID: shownProjectPageID).map { "New chat in \($0.name)" } ?? "New chat")
                    }
                }
                // Wide enough for a row's name, time and thumbnail side by side.
                .navigationSplitViewColumnWidth(min: 270, ideal: 300, max: 400)
        } detail: {
            if let shownProjectPageID {
                ProjectPageView(
                    projectsSession: projectsSession,
                    companionCoordinator: companionCoordinator,
                    projectID: shownProjectPageID,
                    onShowConversation: { self.shownProjectPageID = nil }
                )
                .navigationTitle(projectsSession.project(withID: shownProjectPageID)?.name ?? "Project")
            } else {
                conversationDetail
                    .navigationTitle(companionCoordinator.activeChatSummary?.displayTitle ?? "Cognify")
                    .toolbar {
                        ToolbarItem(placement: .primaryAction) { modelMenu }
                        ToolbarItem(placement: .primaryAction) { chatActionsMenu }
                        ToolbarItem(placement: .primaryAction) { canvasMenu }
                        ToolbarItem(placement: .primaryAction) { guideToggle }
                    }
                    .inspector(isPresented: guideInspectorBinding) {
                        guideInspector
                            .inspectorColumnWidth(min: 260, ideal: 300, max: 380)
                    }
                    .onChange(of: companionCoordinator.activeChatGuide?.id) { _, newGuideID in
                        if newGuideID != nil { isGuideInspectorShown = true }
                    }
            }
        }
        .preferredColorScheme(.dark)
        // A citation anywhere in the window (a reply's chip, a guide answer's link) opens from the chat's project.
        .opensMaterialCitations { [companionCoordinator] citation in
            companionCoordinator.projectsSession.openCitation(citation, inProject: companionCoordinator.activeChatSummary?.projectId)
        }
        // A notification or the island's prep chip asked for a project's page.
        .onAppear { showRequestedProjectPage() }
        .onChange(of: projectsSession.requestedProjectPageID) { _, _ in showRequestedProjectPage() }
        // The chat changed from elsewhere (the island, a new chat): the window shows it.
        .onChange(of: companionCoordinator.activeChatSessionID) { _, _ in shownProjectPageID = nil }
        // A project that's gone (its folder moved away) has no page to show.
        .onChange(of: projectsSession.projects.map(\.projectId)) { _, projectIDs in
            if let shownProjectPageID, !projectIDs.contains(shownProjectPageID) { self.shownProjectPageID = nil }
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

    // MARK: - Sidebar

    private var searchQuery: String { searchText.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func chatMatchesSearch(_ chat: CompanionChatSummary) -> Bool {
        searchQuery.isEmpty
            || chat.displayTitle.localizedCaseInsensitiveContains(searchQuery)
            || (chat.previewText?.localizedCaseInsensitiveContains(searchQuery) ?? false)
    }

    /// Chats in no project (or in one this app doesn't know, which can't be shown under it).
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

    /// While searching, a project shows when its name or one of its chats matches.
    private var visibleProjects: [ProjectSummary] {
        guard !searchQuery.isEmpty else { return projectsSession.projects }
        return projectsSession.projects.filter { project in
            project.name.localizedCaseInsensitiveContains(searchQuery) || !chats(inProject: project.projectId).isEmpty
        }
    }

    private var collapsedProjectIDs: Set<String> {
        Set(collapsedProjectIDsStorage.split(separator: ",").map(String.init))
    }

    /// Searching unfolds every project, so matches are never hidden.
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
    private var sidebar: some View {
        List {
            if !visibleProjects.isEmpty || searchQuery.isEmpty {
                Section("Projects") {
                    ForEach(visibleProjects) { project in
                        projectRows(project)
                    }
                    if searchQuery.isEmpty {
                        SidebarActionRow(title: "New Project…", systemImageName: "folder.badge.plus") {
                            newProjectName = ""
                            isCreatingProject = true
                        }
                        .sidebarRowChrome()
                    }
                }
            }
            // With projects and nothing outside them, an empty "Chats" heading would only be noise.
            if !ungroupedChats.isEmpty || projectsSession.projects.isEmpty || !searchQuery.isEmpty {
                chatsSection
            }
        }
        .listStyle(.sidebar)
        .alert("New project", isPresented: $isCreatingProject) {
            TextField("Name", text: $newProjectName)
            Button("Create") {
                let projectName = newProjectName
                Task {
                    if let createdProject = await projectsSession.createProject(named: projectName) {
                        expandProject(createdProject.projectId)
                        shownProjectPageID = createdProject.projectId
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("A project groups chats and holds what Cognify should know for them: instructions, and materials like textbooks, slides and notes.")
        }
        .safeAreaInset(edge: .bottom) {
            HStack {
                Button(action: onOpenSettings) {
                    Label("Settings", systemImage: "gearshape")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                }
                .buttonStyle(.plain)
                .pointingHandCursorOnHover()
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
    }

    /// The chats that aren't in a project.
    private var chatsSection: some View {
        Section("Chats") {
            ForEach(ungroupedChats) { chat in
                chatRow(chat)
            }
            if ungroupedChats.isEmpty {
                Text(searchQuery.isEmpty ? "No chats yet" : (visibleProjects.isEmpty ? "No matches" : "No other matches"))
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 18)
                    .sidebarRowChrome()
            }
        }
    }

    /// A project's row, then (unfolded) its chats and "New Chat in …".
    @ViewBuilder
    private func projectRows(_ project: ProjectSummary) -> some View {
        let isExpanded = isProjectExpanded(project.projectId)
        ProjectSidebarRow(
            project: project,
            isSelected: shownProjectPageID == project.projectId,
            isExpanded: isExpanded,
            isPreparing: projectsSession.unfinishedPrepJobs(inProject: project.projectId).contains { $0.status.isRunning },
            needsApproval: projectsSession.unfinishedPrepJobs(inProject: project.projectId).contains { $0.status == .awaitingApproval },
            onOpen: { shownProjectPageID = project.projectId },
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
                    Task { await companionCoordinator.createNewChat(inProject: project.projectId) }
                    shownProjectPageID = nil
                }
                .sidebarRowChrome()
            }
        }
    }

    private func chatRow(_ chat: CompanionChatSummary, isInProject: Bool = false) -> some View {
        ChatRowView(
            chat: chat,
            density: .sidebar,
            isSelected: shownProjectPageID == nil && chat.sessionId == companionCoordinator.activeChatSessionID,
            onSelect: {
                shownProjectPageID = nil
                Task { await companionCoordinator.openChat(sessionID: chat.sessionId) }
            }
        )
        .padding(.leading, isInProject ? 14 : 0)
        .contextMenu { chatActions(for: chat) }
        .sidebarRowChrome()
    }

    @ViewBuilder
    private func projectActions(for project: ProjectSummary) -> some View {
        Button("Open Project") { shownProjectPageID = project.projectId }
        Button("New Chat in Project") {
            shownProjectPageID = nil
            Task { await companionCoordinator.createNewChat(inProject: project.projectId) }
        }
        Divider()
        Button("Show in Finder") {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: project.folderPath)])
        }
    }

    /// Moves a chat into a project, or out of the one it's in.
    @ViewBuilder
    private func moveToProjectMenu(for chat: CompanionChatSummary) -> some View {
        Menu("Move to Project") {
            ForEach(projectsSession.projects) { project in
                Button(project.name) {
                    expandProject(project.projectId)
                    Task { await projectsSession.moveChat(chat.sessionId, toProject: project.projectId) }
                }
                .disabled(chat.projectId == project.projectId)
            }
            if projectsSession.projects.isEmpty {
                Button("No projects yet") {}.disabled(true)
            }
            if chat.projectId != nil {
                Divider()
                Button("Remove from Project") {
                    Task { await projectsSession.moveChat(chat.sessionId, toProject: nil) }
                }
            }
        }
    }

    private func showRequestedProjectPage() {
        guard let requestedProjectPageID = projectsSession.requestedProjectPageID else { return }
        projectsSession.requestedProjectPageID = nil
        expandProject(requestedProjectPageID)
        shownProjectPageID = requestedProjectPageID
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
    private var conversationDetail: some View {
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
        .onReceive(companionCoordinator.canvasSession.revealRequests) { _ in isCanvasShown = true }
    }

    private var isShowingCanvas: Bool {
        isCanvasShown && (canvasSession.activeCanvas.map { !$0.isLive } ?? false)
    }

    /// Messages in a readable column (like a page), the composer under them.
    private var conversationColumn: some View {
        VStack(spacing: 0) {
            ConversationMessageList(companionCoordinator: companionCoordinator, horizontalPadding: isShowingCanvas ? 20 : 32)
                .frame(maxWidth: 820)
            ConversationComposer(companionCoordinator: companionCoordinator, draft: $draft, showsLessonControls: true)
                .frame(maxWidth: 780)
                .padding(.horizontal, isShowingCanvas ? 14 : 24)
                .padding(.bottom, 10)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: - Canvas

    /// New board, the chat's canvases, show or hide the open one.
    private var canvasMenu: some View {
        Menu {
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

// MARK: - Sidebar rows (Phase 6)

private extension View {
    /// The sidebar's row insets and clear background (the rows draw their own selection).
    func sidebarRowChrome() -> some View {
        self
            .listRowInsets(EdgeInsets(top: 1, leading: 0, bottom: 1, trailing: 0))
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
    }
}

/// A project in the sidebar: its avatar, name and counts, and a chevron that
/// folds its chats away. Clicking the row opens the project's page.
private struct ProjectSidebarRow: View {
    let project: ProjectSummary
    let isSelected: Bool
    let isExpanded: Bool
    /// A lesson is being prepared in it: a spinner instead of the counts' icon.
    let isPreparing: Bool
    /// A prepared plan is waiting for the user to check it.
    let needsApproval: Bool
    let onOpen: () -> Void
    let onToggleExpanded: () -> Void

    @State private var isHovered = false

    private var rowShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: CognifyDesign.Metrics.rowCornerRadius, style: .continuous)
    }

    var body: some View {
        HStack(spacing: 0) {
            Button(action: onToggleExpanded) {
                Image(systemName: "chevron.right")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .rotationEffect(.degrees(isExpanded ? 90 : 0))
                    .frame(width: 18, height: 30)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(isExpanded ? "Hide this project's chats" : "Show this project's chats")
            Button(action: onOpen) {
                HStack(spacing: 10) {
                    ProjectAvatarView(projectName: project.name, diameter: CognifyDesign.Metrics.sidebarAvatarDiameter)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(project.name)
                            .font(CognifyDesign.Typography.body.weight(.semibold))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                            .lineLimit(1)
                        Text(subtitle)
                            .font(CognifyDesign.Typography.meta.weight(.regular))
                            .foregroundStyle(needsApproval ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    if isPreparing {
                        ProgressView()
                            .controlSize(.small)
                            .scaleEffect(0.6)
                            .frame(width: 16, height: 16)
                            .help("A lesson is being prepared")
                    } else if needsApproval {
                        Circle()
                            .fill(CognifyDesign.Palette.silver)
                            .frame(width: 6, height: 6)
                            .help("A lesson plan is waiting for you to check it")
                    }
                }
                .padding(.trailing, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .frame(height: CognifyDesign.Metrics.sidebarRowHeight)
                .contentShape(rowShape)
            }
            .buttonStyle(.plain)
        }
        .background(rowBackground)
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
        .animation(.spring(response: 0.3, dampingFraction: 0.85), value: isExpanded)
        .pointingHandCursorOnHover()
    }

    /// "4 chats · 6 materials", or what needs the user.
    private var subtitle: String {
        if needsApproval { return "A plan to check" }
        if isPreparing { return "Preparing a lesson…" }
        func counted(_ count: Int, _ singular: String) -> String { count == 1 ? "1 \(singular)" : "\(count) \(singular)s" }
        return "\(counted(project.chatCount, "chat")) · \(counted(project.materialCount, "material"))"
    }

    @ViewBuilder
    private var rowBackground: some View {
        if isSelected || isHovered {
            rowShape
                .fill(isSelected ? CognifyDesign.Palette.selectedFill : CognifyDesign.Palette.hoverFill)
                .overlay(rowShape.strokeBorder(isSelected ? CognifyDesign.Palette.selectedRim : CognifyDesign.Palette.hoverRim, lineWidth: 1))
        }
    }
}

/// "New Project…", "New Chat in Computer Networks": a quiet row with a plus.
private struct SidebarActionRow: View {
    let title: String
    let systemImageName: String
    var isIndented = false
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: systemImageName)
                    .font(.system(size: 10, weight: .bold))
                    .frame(width: 18)
                Text(title)
                    .font(CognifyDesign.Typography.meta)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Spacer(minLength: 0)
            }
            .foregroundStyle(isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.tertiaryText)
            .padding(.leading, isIndented ? 32 : 18)
            .frame(height: 28)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
    }
}
