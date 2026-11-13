//
//  ProjectPageView.swift
//  Cognify
//
//  A project's page, in the full window's detail pane (Phase 6): what the
//  project knows and what's prepared in it.
//
//    (◉)  Computer Networks  ✎                    [New Chat] [Prepare a Lesson…]
//         4 chats · 6 materials · 2 lessons
//
//    Instructions     how to teach this subject, my level, exam focus
//                     (saved a moment after typing stops); the model its chats use
//    Lessons          each with its prep's status: Start / Resume, Check Plan,
//                     Cancel, Prepare Again
//    Materials        PDFs, slides, notes, images, drawings; drop files here, or
//                     a folder to link it (an Obsidian vault folder, kept in sync)
//    Chats            the project's chats (also in the sidebar)
//
//  Pro Black like the rest of the window: graphite cards with faint rims on
//  near-black, silver text, a silver capsule for the main action (blue stays
//  for unread and send).
//

import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct ProjectPageView: View {
    @ObservedObject var projectsSession: ProjectsSession
    @ObservedObject var companionCoordinator: CompanionCoordinator
    let projectID: String
    /// Leaves the page for the conversation (a chat was opened, or a lesson started in one).
    let onShowConversation: () -> Void

    @State private var instructionsDraft = ""
    /// What instructions.md holds as far as this page knows (the draft is compared with it).
    @State private var savedInstructions = ""
    @State private var instructionsSaveState = InstructionsSaveState.saved
    @State private var instructionsSaveTask: Task<Void, Never>?
    @State private var isPrepSheetShown = false
    @State private var planEditorLesson: LessonSummary?
    @State private var isRenaming = false
    @State private var renameText = ""
    @State private var isMaterialDropTargeted = false
    /// A lesson whose Start was clicked, until it has started (its button shows progress).
    @State private var lessonBeingStartedID: String?

    private enum InstructionsSaveState: Equatable {
        case saved
        case editing
        case saving
        case failed
    }

    /// Typing stops this long before the instructions are saved.
    private static let instructionsSaveDelayNanoseconds: UInt64 = 900_000_000
    /// The Chats card lists this many; the sidebar has them all.
    private static let maximumChatRows = 6

    var body: some View {
        Group {
            if let project = projectsSession.project(withID: projectID) {
                ScrollView(.vertical) {
                    VStack(alignment: .leading, spacing: 18) {
                        header(project)
                        if let problemMessage = projectsSession.problemMessage {
                            problemBanner(problemMessage)
                        }
                        instructionsCard(project)
                        lessonsCard(project)
                        materialsCard(project)
                        chatsCard(project)
                    }
                    .frame(maxWidth: 780, alignment: .leading)
                    .padding(.horizontal, 32)
                    .padding(.top, 18)
                    .padding(.bottom, 32)
                    .frame(maxWidth: .infinity)
                }
                .sheet(isPresented: $isPrepSheetShown) {
                    PrepSheetView(projectsSession: projectsSession, project: project, onClose: { isPrepSheetShown = false })
                }
                .sheet(item: $planEditorLesson) { lesson in
                    LessonPlanEditorView(
                        projectsSession: projectsSession,
                        projectID: lesson.projectId,
                        lessonID: lesson.lessonId,
                        onClose: { planEditorLesson = nil }
                    )
                }
                .alert("Rename project", isPresented: $isRenaming) {
                    TextField("Name", text: $renameText)
                    Button("Rename") {
                        let newName = renameText
                        Task { await projectsSession.renameProject(projectID, to: newName) }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("The project's folder in Documents › Cognify › projects takes the new name too.")
                }
                .onAppear { adoptSavedInstructions(project.instructions) }
                .onChange(of: project.instructions) { _, newInstructions in
                    // Changed elsewhere (the file edited by hand): taken in unless the user is typing.
                    if instructionsDraft == savedInstructions { adoptSavedInstructions(newInstructions) }
                }
            } else {
                VStack(spacing: 8) {
                    Text("This project isn't here any more")
                        .font(CognifyDesign.Typography.rowTitle)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    Text("Its folder may have been moved out of Documents › Cognify › projects.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(CognifyDesign.Palette.contentBlack)
        .environment(\.colorScheme, .dark)
        .task(id: projectID) {
            await projectsSession.loadProjectPage(projectID: projectID, chatSessionIDs: projectChats.map(\.sessionId))
        }
        .onChange(of: projectID) { previousProjectID, _ in
            // Typing that hadn't been saved belongs to the project it was typed in.
            saveInstructionsNow(forProject: previousProjectID)
            if let project = projectsSession.project(withID: projectID) { adoptSavedInstructions(project.instructions) }
        }
        .onDisappear { saveInstructionsNow(forProject: projectID) }
    }

    private var projectChats: [CompanionChatSummary] {
        companionCoordinator.chatSummaries.filter { $0.projectId == projectID }
    }

    // MARK: - Header

    private func header(_ project: ProjectSummary) -> some View {
        HStack(alignment: .center, spacing: 14) {
            ProjectAvatarView(projectName: project.name, diameter: 52)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(project.name)
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .onTapGesture(count: 2) { beginRenaming(project) }
                    ProjectPageIconButton(systemImageName: "pencil", helpText: "Rename the project") { beginRenaming(project) }
                    ProjectPageIconButton(systemImageName: "folder", helpText: "Show the project's folder in Finder") {
                        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: project.folderPath)])
                    }
                }
                Text(ProjectCountsText.text(for: project))
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            }
            Spacer(minLength: 12)
            GlassControlGroup {
                HStack(spacing: 8) {
                    Button(action: startNewChat) {
                        Label("New Chat", systemImage: "square.and.pencil")
                    }
                    .buttonStyle(CognifyGlassCapsuleButtonStyle())
                    .help("A new chat in this project: it gets the instructions and can cite the materials")
                    Button(action: { isPrepSheetShown = true }) {
                        Label("Prepare a Lesson…", systemImage: "sparkles")
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                    .help("Opus prepares a lesson from this project's materials in the background")
                }
            }
        }
    }

    private func beginRenaming(_ project: ProjectSummary) {
        renameText = project.name
        isRenaming = true
    }

    private func startNewChat() {
        Task {
            await companionCoordinator.createNewChat(inProject: projectID)
            onShowConversation()
        }
    }

    private func problemBanner(_ problemMessage: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 11))
            Text(problemMessage)
                .font(CognifyDesign.Typography.body)
                .lineLimit(3)
                .textSelection(.enabled)
            Spacer(minLength: 8)
            ProjectPageIconButton(systemImageName: "xmark", helpText: "Dismiss") { projectsSession.dismissProblem() }
        }
        .foregroundStyle(CognifyDesign.Palette.problem)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(CognifyDesign.Palette.problem.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(CognifyDesign.Palette.problem.opacity(0.25), lineWidth: 1))
    }

    // MARK: - Instructions

    private func instructionsCard(_ project: ProjectSummary) -> some View {
        ProjectPageCard(title: "Instructions", accessory: { instructionsSaveIndicator }) {
            VStack(alignment: .leading, spacing: 10) {
                ZStack(alignment: .topLeading) {
                    if instructionsDraft.isEmpty {
                        Text("How should Cognify teach this? Your level, what you already know, what your exams focus on, how you like things explained…")
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 8)
                            .allowsHitTesting(false)
                    }
                    TextEditor(text: $instructionsDraft)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .scrollContentBackground(.hidden)
                        .padding(.vertical, 8)
                        // In a scroll view the editor gets its ideal height; it scrolls inside past that.
                        .frame(minHeight: 110, idealHeight: 150, maxHeight: 240)
                        .onChange(of: instructionsDraft) { _, _ in scheduleInstructionsSave() }
                }
                .padding(.horizontal, 6)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.white.opacity(0.03)))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))

                HStack(spacing: 10) {
                    Text("Every chat in this project gets these, and so does every lesson prepared here.")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    Spacer(minLength: 8)
                    modelPicker(project)
                }
            }
        }
    }

    @ViewBuilder
    private var instructionsSaveIndicator: some View {
        switch instructionsSaveState {
        case .saved:
            if !savedInstructions.isEmpty {
                Label("Saved", systemImage: "checkmark")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            }
        case .editing:
            EmptyView()
        case .saving:
            Text("Saving…")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
        case .failed:
            Button("Couldn't save. Try Again") { saveInstructionsNow(forProject: projectID) }
                .buttonStyle(.plain)
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.problem)
                .pointingHandCursorOnHover()
        }
    }

    private func modelPicker(_ project: ProjectSummary) -> some View {
        let appModelName = FullAppView.modelChoices.first { $0.alias == companionCoordinator.selectedModelAlias }?.name ?? "Sonnet"
        return Picker("Model", selection: Binding(
            get: { project.defaultModel ?? "" },
            set: { chosenAlias in
                Task { await projectsSession.setDefaultModel(chosenAlias.isEmpty ? nil : chosenAlias, forProject: project.projectId) }
            }
        )) {
            Text("Same as the app (\(appModelName))").tag("")
            Divider()
            ForEach(FullAppView.modelChoices, id: \.alias) { modelChoice in
                Text(modelChoice.name).tag(modelChoice.alias)
            }
        }
        .pickerStyle(.menu)
        .fixedSize()
        .font(CognifyDesign.Typography.meta)
        .help("The Claude model for this project's chats")
    }

    private func adoptSavedInstructions(_ instructions: String) {
        savedInstructions = instructions
        instructionsDraft = instructions
        instructionsSaveState = .saved
    }

    private func scheduleInstructionsSave() {
        guard instructionsDraft != savedInstructions else {
            instructionsSaveTask?.cancel()
            if instructionsSaveState == .editing { instructionsSaveState = .saved }
            return
        }
        instructionsSaveState = .editing
        instructionsSaveTask?.cancel()
        let projectIDBeingEdited = projectID
        instructionsSaveTask = Task {
            try? await Task.sleep(nanoseconds: Self.instructionsSaveDelayNanoseconds)
            guard !Task.isCancelled else { return }
            await saveInstructions(instructionsDraft, forProject: projectIDBeingEdited)
        }
    }

    /// Saves what's typed now (leaving the page or switching projects), if it isn't saved yet.
    private func saveInstructionsNow(forProject projectIDBeingEdited: String) {
        instructionsSaveTask?.cancel()
        guard instructionsDraft != savedInstructions else { return }
        let draftToSave = instructionsDraft
        instructionsSaveTask = Task { await saveInstructions(draftToSave, forProject: projectIDBeingEdited) }
    }

    private func saveInstructions(_ instructions: String, forProject projectIDBeingEdited: String) async {
        if projectIDBeingEdited == projectID { instructionsSaveState = .saving }
        let didSave = await projectsSession.saveInstructions(instructions, forProject: projectIDBeingEdited)
        // The page moved on to another project meanwhile: nothing here to update.
        guard projectIDBeingEdited == projectID else { return }
        if didSave {
            savedInstructions = instructions
            instructionsSaveState = instructionsDraft == instructions ? .saved : .editing
        } else {
            instructionsSaveState = .failed
        }
    }

    // MARK: - Lessons

    private func lessonsCard(_ project: ProjectSummary) -> some View {
        let lessons = projectsSession.lessonsByProjectID[project.projectId]
        return ProjectPageCard(title: "Lessons", accessory: {
            Button(action: { isPrepSheetShown = true }) {
                Label("Prepare", systemImage: "plus")
            }
            .buttonStyle(CognifyGlassCapsuleButtonStyle(isSmall: true))
            .help("Prepare a lesson")
        }) {
            if let lessons {
                if lessons.isEmpty {
                    ProjectPageEmptyText("No lessons yet. Prepare one and Opus gets it ready in the background (a few minutes), from this project's materials; you can keep using Cognify meanwhile.")
                } else {
                    VStack(spacing: 2) {
                        ForEach(lessons) { lesson in
                            ProjectLessonRow(
                                lesson: lesson,
                                prepJob: projectsSession.prepJob(forLessonID: lesson.lessonId),
                                resumesInChat: projectsSession.sessionIDResumingLesson(lesson, amongChats: companionCoordinator.chatSummaries)
                                    .flatMap { sessionID in companionCoordinator.chatSummaries.first { $0.sessionId == sessionID } },
                                isStarting: lessonBeingStartedID == lesson.lessonId,
                                onStart: { play(lesson) },
                                onOpenPlan: { planEditorLesson = lesson },
                                onCancel: { prepJob in Task { await projectsSession.cancelPrep(prepJob.jobId) } },
                                onPrepareAgain: { prepJob in Task { await projectsSession.prepareAgain(prepJob) } },
                                onShowInFinder: {
                                    let lessonFolderURL = URL(fileURLWithPath: project.folderPath)
                                        .appendingPathComponent("lessons", isDirectory: true)
                                        .appendingPathComponent(lesson.folderName, isDirectory: true)
                                    NSWorkspace.shared.activateFileViewerSelecting([lessonFolderURL])
                                }
                            )
                        }
                    }
                }
            } else {
                ProjectPageLoadingRow()
            }
        }
    }

    private func play(_ lesson: LessonSummary) {
        guard lessonBeingStartedID == nil else { return }
        lessonBeingStartedID = lesson.lessonId
        Task {
            let didStart = await projectsSession.playLesson(lesson, companionCoordinator: companionCoordinator)
            lessonBeingStartedID = nil
            if didStart { onShowConversation() }
        }
    }

    // MARK: - Materials

    private func materialsCard(_ project: ProjectSummary) -> some View {
        let materials = projectsSession.materialsByProjectID[project.projectId]
        return ProjectPageCard(
            title: "Materials",
            isHighlighted: isMaterialDropTargeted,
            accessory: {
                HStack(spacing: 6) {
                    Button(action: { chooseFilesToAdd(toProject: project.projectId) }) {
                        Label("Add Files…", systemImage: "plus")
                    }
                    .buttonStyle(CognifyGlassCapsuleButtonStyle(isSmall: true))
                    .help("Add PDFs, slides, documents, notes, images or Excalidraw drawings (they're copied into the project)")
                    Button(action: { chooseFolderToLink(toProject: project.projectId) }) {
                        Label("Link a Folder…", systemImage: "link")
                    }
                    .buttonStyle(CognifyGlassCapsuleButtonStyle(isSmall: true))
                    .help("Index a folder where it is, like an Obsidian vault folder: changes to it are picked up")
                }
            }
        ) {
            VStack(alignment: .leading, spacing: 2) {
                if let materials {
                    ForEach(materials) { material in
                        ProjectMaterialRow(
                            material: material,
                            onOpen: { projectsSession.openMaterial(material.materialId, inProject: project.projectId, pageNumber: 1) },
                            onRemove: { Task { await projectsSession.removeMaterial(material.materialId, fromProject: project.projectId) } }
                        )
                    }
                    materialDropHint(isEmpty: materials.isEmpty)
                } else {
                    ProjectPageLoadingRow()
                }
            }
        }
        .dropDestination(for: URL.self) { droppedURLs, _ in
            let fileURLs = droppedURLs.filter(\.isFileURL)
            guard !fileURLs.isEmpty else { return false }
            Task { await projectsSession.addMaterials(from: fileURLs, toProject: project.projectId) }
            return true
        } isTargeted: { isTargeted in
            isMaterialDropTargeted = isTargeted
        }
    }

    private func materialDropHint(isEmpty: Bool) -> some View {
        HStack(spacing: 10) {
            Image(systemName: isMaterialDropTargeted ? "arrow.down.doc.fill" : "arrow.down.doc")
                .font(.system(size: 15))
                .foregroundStyle(isMaterialDropTargeted ? CognifyDesign.Palette.silver : CognifyDesign.Palette.tertiaryText)
            Text(isMaterialDropTargeted
                ? "Drop to add"
                : (isEmpty
                    ? "Drop PDFs, slides, notes, images or Excalidraw drawings here. Drop a folder (like an Obsidian vault folder) to link it: it stays where it is and changes are picked up."
                    : "Drop more files here, or a folder to link it."))
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(isMaterialDropTargeted ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.tertiaryText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, isEmpty ? 16 : 9)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
                .foregroundStyle(isMaterialDropTargeted ? CognifyDesign.Palette.silver.opacity(0.6) : CognifyDesign.Palette.hoverRim)
        )
        .padding(.top, 6)
        .animation(.easeOut(duration: 0.15), value: isMaterialDropTargeted)
    }

    private func chooseFilesToAdd(toProject projectID: String) {
        let openPanel = NSOpenPanel()
        openPanel.title = "Add Materials"
        openPanel.prompt = "Add"
        openPanel.allowsMultipleSelection = true
        openPanel.canChooseDirectories = false
        openPanel.canChooseFiles = true
        openPanel.allowedContentTypes = Self.supportedMaterialTypes
        guard openPanel.runModal() == .OK else { return }
        let chosenURLs = openPanel.urls
        Task { await projectsSession.addMaterials(from: chosenURLs, toProject: projectID) }
    }

    private func chooseFolderToLink(toProject projectID: String) {
        let openPanel = NSOpenPanel()
        openPanel.title = "Link a Folder"
        openPanel.message = "Cognify indexes the notes, PDFs and drawings in it where they are, and picks up changes."
        openPanel.prompt = "Link"
        openPanel.canChooseDirectories = true
        openPanel.canChooseFiles = false
        openPanel.allowsMultipleSelection = false
        guard openPanel.runModal() == .OK, let folderURL = openPanel.url else { return }
        Task { await projectsSession.linkFolder(folderURL, toProject: projectID) }
    }

    /// What the bridge can read (materials/extractText.ts); Keynote and Pages files are
    /// let through so the bridge can say to export them as PDF.
    private static let supportedMaterialTypes: [UTType] = {
        let fileExtensions = [
            "pdf", "pptx", "key", "pages", "docx", "doc", "rtf", "rtfd", "odt", "html", "htm",
            "md", "markdown", "txt", "excalidraw", "png", "jpg", "jpeg", "heic", "gif", "webp",
        ]
        return fileExtensions.compactMap { UTType(filenameExtension: $0) }
    }()

    // MARK: - Chats

    private func chatsCard(_ project: ProjectSummary) -> some View {
        let chats = projectChats
        return ProjectPageCard(title: "Chats", accessory: {
            Button(action: startNewChat) {
                Label("New Chat", systemImage: "plus")
            }
            .buttonStyle(CognifyGlassCapsuleButtonStyle(isSmall: true))
        }) {
            if chats.isEmpty {
                ProjectPageEmptyText("No chats yet. Chats here get the instructions above, and answers from the materials cite the file and page.")
            } else {
                VStack(spacing: 0) {
                    ForEach(chats.prefix(Self.maximumChatRows)) { chat in
                        ChatRowView(
                            chat: chat,
                            density: .sidebar,
                            isSelected: false,
                            onSelect: {
                                Task { await companionCoordinator.openChat(sessionID: chat.sessionId) }
                                onShowConversation()
                            }
                        )
                    }
                    if chats.count > Self.maximumChatRows {
                        Text("\(chats.count - Self.maximumChatRows) more in the sidebar")
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.leading, 18)
                            .padding(.top, 6)
                    }
                }
            }
        }
    }
}

// MARK: - Lesson row

private struct ProjectLessonRow: View {
    let lesson: LessonSummary
    /// Its prep, while the bridge has it: live progress and the error, if any.
    let prepJob: PrepJob?
    /// A chat part-way through this lesson: Start becomes Resume there.
    let resumesInChat: CompanionChatSummary?
    let isStarting: Bool
    let onStart: () -> Void
    let onOpenPlan: () -> Void
    let onCancel: (PrepJob) -> Void
    let onPrepareAgain: (PrepJob) -> Void
    let onShowInFinder: () -> Void

    @State private var isHovered = false

    /// The job's status is fresher than the list's (it streams in with prep_updated).
    private var status: PrepJobStatus { prepJob?.status ?? lesson.status }

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            leadingSymbol
            VStack(alignment: .leading, spacing: 3) {
                Text(lesson.title)
                    .font(CognifyDesign.Typography.body.weight(.semibold))
                    .foregroundStyle(status == .cancelled ? CognifyDesign.Palette.secondaryText : CognifyDesign.Palette.primaryText)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Text(detailLine)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(status == .failed ? CognifyDesign.Palette.problem : CognifyDesign.Palette.secondaryText)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                if status == .preparing, let prepJob, prepJob.unitsTotal > 0 {
                    PrepProgressBar(fraction: Double(prepJob.unitsDone) / Double(prepJob.unitsTotal))
                        .frame(maxWidth: 240)
                        .padding(.top, 2)
                }
            }
            Spacer(minLength: 10)
            actions
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 9)
        .background(
            RoundedRectangle(cornerRadius: CognifyDesign.Metrics.rowCornerRadius, style: .continuous)
                .fill(isHovered ? CognifyDesign.Palette.hoverFill : Color.clear)
        )
        .contentShape(Rectangle())
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
        .contextMenu {
            Button(status == .awaitingApproval ? "Check Plan…" : "Show Plan…", action: onOpenPlan)
                .disabled(status == .queued || status == .planning)
            Button("Show in Finder", action: onShowInFinder)
            if let prepJob, status.isUnfinished {
                Divider()
                Button("Cancel Preparation", role: .destructive) { onCancel(prepJob) }
            }
        }
    }

    @ViewBuilder
    private var leadingSymbol: some View {
        ZStack {
            Circle()
                .fill(RadialGradient(colors: [Color(hex: 0x2A2B30), Color(hex: 0x0B0B0D)], center: UnitPoint(x: 0.3, y: 0.25), startRadius: 0, endRadius: 26))
                .rimLit(Circle(), intensity: 0.8)
            if status.isRunning {
                if let prepJob, prepJob.unitsTotal > 0 {
                    LessonProgressRing(fraction: Double(prepJob.unitsDone) / Double(prepJob.unitsTotal), isFinished: false, diameter: 22)
                } else {
                    ProgressView().controlSize(.small).scaleEffect(0.8)
                }
            } else {
                Image(systemName: status == .failed ? "exclamationmark.triangle" : LessonUnitTypeLabel.systemImageName(for: lesson.taskType))
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(status == .failed ? CognifyDesign.Palette.problem : CognifyDesign.Palette.silver)
            }
        }
        .frame(width: 34, height: 34)
    }

    /// "Explain · 7 units · ready", "Preparing · Unit 3 of 7: Slow start", "Plan ready to check"…
    private var detailLine: String {
        let taskTypeName = LessonUnitTypeLabel.name(for: lesson.taskType)
        let focusText = prepJob?.focus.flatMap { $0.isEmpty ? nil : "only \($0)" }
        switch status {
        case .ready:
            let unitCountText = lesson.unitCount == 1 ? "1 unit" : "\(lesson.unitCount) units"
            var parts = [taskTypeName, unitCountText]
            if let focusText { parts.append(focusText) }
            if let resumesInChat { parts.append("part-way through in “\(resumesInChat.displayTitle)”") }
            return parts.joined(separator: " · ")
        case .queued:
            return [taskTypeName, "Queued: starts when the lesson before it is done", focusText].compactMap { $0 }.joined(separator: " · ")
        case .planning:
            return [taskTypeName, "Planning…", focusText].compactMap { $0 }.joined(separator: " · ")
        case .awaitingApproval:
            return "Plan ready to check: remove, reorder, add or refocus units, then approve"
        case .preparing:
            if let currentActivity = prepJob?.currentActivity, !currentActivity.isEmpty {
                return "\(taskTypeName) · \(currentActivity)"
            }
            return "\(taskTypeName) · Preparing…"
        case .failed:
            return "Couldn't prepare it: \(prepJob?.errorMessage ?? "something went wrong")"
        case .cancelled:
            return "\(taskTypeName) · Cancelled"
        }
    }

    @ViewBuilder
    private var actions: some View {
        switch status {
        case .ready:
            Button(action: onStart) {
                if isStarting {
                    ProgressView().controlSize(.small).scaleEffect(0.7).frame(width: 40)
                } else {
                    Label(resumesInChat == nil ? "Start" : "Resume", systemImage: "play.fill")
                }
            }
            .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
            .disabled(isStarting)
            .help(resumesInChat.map { "Carry on in “\($0.displayTitle)”, at the unit you were on" } ?? "Play the lesson in a new chat of this project")
        case .awaitingApproval:
            Button("Check Plan…", action: onOpenPlan)
                .buttonStyle(CognifyProminentCapsuleButtonStyle(isSmall: true))
        case .queued, .planning, .preparing:
            if let prepJob {
                Button("Cancel") { onCancel(prepJob) }
                    .buttonStyle(CognifyGlassCapsuleButtonStyle(isSmall: true))
                    .help("Stop preparing this lesson")
            }
        case .failed, .cancelled:
            if let prepJob {
                Button("Prepare Again") { onPrepareAgain(prepJob) }
                    .buttonStyle(CognifyGlassCapsuleButtonStyle(isSmall: true))
                    .help("Queue it again with the same request")
            }
        }
    }
}

/// A thin silver bar: units prepared so far.
struct PrepProgressBar: View {
    let fraction: Double

    var body: some View {
        GeometryReader { barGeometry in
            ZStack(alignment: .leading) {
                Capsule().fill(CognifyDesign.Palette.silver.opacity(0.14))
                Capsule()
                    .fill(CognifyDesign.Palette.silver.opacity(0.85))
                    .frame(width: max(4, barGeometry.size.width * min(max(fraction, 0), 1)))
            }
        }
        .frame(height: 3)
        .animation(.easeOut(duration: 0.3), value: fraction)
    }
}

// MARK: - Material row

private struct ProjectMaterialRow: View {
    let material: StoredMaterial
    let onOpen: () -> Void
    let onRemove: () -> Void

    @State private var isHovered = false
    @State private var isConfirmingRemoval = false

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: MaterialKindLabel.systemImageName(for: material.kind))
                .font(.system(size: 14, weight: .regular))
                .foregroundStyle(material.status == .failed ? CognifyDesign.Palette.problem : CognifyDesign.Palette.silver.opacity(0.85))
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(material.title)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    if material.linkId != nil {
                        Image(systemName: "link")
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .help("In a linked folder: \((material.filePath as NSString).deletingLastPathComponent)")
                    }
                }
                Text(detailLine)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(material.status == .failed ? CognifyDesign.Palette.problem : CognifyDesign.Palette.tertiaryText)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if material.status == .indexing {
                ProgressView().controlSize(.small).scaleEffect(0.7)
                    .help("Reading it so chats can search it…")
            }
            if isConfirmingRemoval {
                Button("Remove", role: .destructive) {
                    isConfirmingRemoval = false
                    onRemove()
                }
                .buttonStyle(CognifyGlassCapsuleButtonStyle(isSmall: true))
                .help(material.linkId == nil ? "Remove it from the project (the copy in the project is deleted)" : "Stop using this file (it stays in its folder)")
                Button("Keep") { isConfirmingRemoval = false }
                    .buttonStyle(CognifyGlassCapsuleButtonStyle(isSmall: true))
            } else {
                ProjectPageIconButton(systemImageName: "trash", helpText: "Remove from the project") { isConfirmingRemoval = true }
                    .opacity(isHovered ? 1 : 0)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(isHovered ? CognifyDesign.Palette.hoverFill : Color.clear)
        )
        .contentShape(Rectangle())
        .onTapGesture(perform: onOpen)
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
        .help(material.status == .failed ? (material.errorMessage ?? "Couldn't read it") : "Open \(material.fileName)")
        .contextMenu {
            Button("Open", action: onOpen)
            Button("Open in Default App") { NSWorkspace.shared.open(URL(fileURLWithPath: material.filePath)) }
            Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: material.filePath)]) }
            Divider()
            Button("Remove from Project", role: .destructive, action: onRemove)
        }
    }

    /// "PDF · 852 pages", "Reading…", "Couldn't read it: Export it as a PDF and add that".
    private var detailLine: String {
        switch material.status {
        case .indexing:
            return "\(MaterialKindLabel.name(for: material.kind)) · Reading…"
        case .failed:
            return "Couldn't read it: \(material.errorMessage ?? "unknown problem")"
        case .indexed:
            let pageCountText = material.pageCount == 1
                ? "1 \(MaterialKindLabel.pageName(for: material.kind))"
                : "\(material.pageCount) \(MaterialKindLabel.pageName(for: material.kind))s"
            let sizeText = ByteCountFormatter.string(fromByteCount: Int64(material.sourceSize), countStyle: .file)
            return [MaterialKindLabel.name(for: material.kind), material.kind == .image ? nil : pageCountText, sizeText]
                .compactMap { $0 }
                .joined(separator: " · ")
        }
    }
}

enum MaterialKindLabel {
    static func name(for kind: MaterialKind) -> String {
        switch kind {
        case .pdf: "PDF"
        case .slides: "Slides"
        case .document: "Document"
        case .note: "Note"
        case .image: "Image"
        case .drawing: "Drawing"
        }
    }

    /// What one of its pages is called.
    static func pageName(for kind: MaterialKind) -> String {
        switch kind {
        case .pdf: "page"
        case .slides: "slide"
        case .document, .note, .drawing, .image: "section"
        }
    }

    static func systemImageName(for kind: MaterialKind) -> String {
        switch kind {
        case .pdf: "doc.richtext"
        case .slides: "rectangle.on.rectangle"
        case .document: "doc.text"
        case .note: "note.text"
        case .image: "photo"
        case .drawing: "scribble"
        }
    }
}

// MARK: - Shared pieces

/// "4 chats · 6 materials · 2 lessons"
enum ProjectCountsText {
    static func text(for project: ProjectSummary) -> String {
        func counted(_ count: Int, _ singular: String) -> String { count == 1 ? "1 \(singular)" : "\(count) \(singular)s" }
        return [counted(project.chatCount, "chat"), counted(project.materialCount, "material"), counted(project.lessonCount, "lesson")]
            .joined(separator: " · ")
    }
}

/// A graphite card with a faint rim (like the expanded island's sidebar card): a title line, then its content.
struct ProjectPageCard<Accessory: View, Content: View>: View {
    let title: String
    var isHighlighted = false
    @ViewBuilder let accessory: () -> Accessory
    @ViewBuilder let content: () -> Content

    var body: some View {
        let cardShape = RoundedRectangle(cornerRadius: CognifyDesign.Metrics.expandedSidebarCornerRadius, style: .continuous)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text(title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                Spacer(minLength: 8)
                accessory()
            }
            .frame(minHeight: 24)
            .padding(.horizontal, 4)
            content()
        }
        .padding(12)
        .background(cardShape.fill(Color.white.opacity(isHighlighted ? 0.06 : 0.035)))
        .overlay(cardShape.strokeBorder(isHighlighted ? CognifyDesign.Palette.silver.opacity(0.45) : Color.white.opacity(0.06), lineWidth: 1))
        .animation(.easeOut(duration: 0.15), value: isHighlighted)
    }
}

private struct ProjectPageEmptyText: View {
    let text: String

    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text)
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 6)
            .padding(.bottom, 4)
    }
}

private struct ProjectPageLoadingRow: View {
    var body: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.small).scaleEffect(0.7)
            Text("Loading…")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 6)
    }
}

/// A small icon button that lights on hover (rename, Finder, remove, dismiss).
struct ProjectPageIconButton: View {
    let systemImageName: String
    let helpText: String
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImageName)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.tertiaryText)
                .frame(width: 24, height: 24)
                .background(Circle().fill(isHovered ? CognifyDesign.Palette.hoverFill : Color.clear))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help(helpText)
        .pointingHandCursorOnHover()
    }
}

/// A project's avatar: the chat avatars' rim-lit black disc, with a folder
/// mark and the project's initial in silver.
struct ProjectAvatarView: View {
    let projectName: String
    let diameter: CGFloat

    private var initial: String {
        projectName.first(where: { $0.isLetter || $0.isNumber }).map { String($0).uppercased() } ?? "•"
    }

    var body: some View {
        RoundedRectangle(cornerRadius: diameter * 0.3, style: .continuous)
            .fill(RadialGradient(
                colors: [Color(hex: 0x2A2B30), Color(hex: 0x0B0B0D)],
                center: UnitPoint(x: 0.3, y: 0.25),
                startRadius: 0,
                endRadius: diameter * 0.8
            ))
            .overlay(
                Text(initial)
                    .font(.system(size: diameter * 0.42, weight: .semibold, design: .rounded))
                    .foregroundStyle(CognifyDesign.Palette.silver)
            )
            .rimLit(RoundedRectangle(cornerRadius: diameter * 0.3, style: .continuous))
            .frame(width: diameter, height: diameter)
    }
}

// MARK: - Button styles

/// The main action: a silver capsule with black text (Pro Black keeps the
/// blue for unread and send), brighter on hover, dimmed when disabled.
struct CognifyProminentCapsuleButtonStyle: ButtonStyle {
    var isSmall = false

    func makeBody(configuration: Configuration) -> some View {
        CognifyProminentCapsule(configuration: configuration, isSmall: isSmall)
    }

    private struct CognifyProminentCapsule: View {
        let configuration: ButtonStyleConfiguration
        let isSmall: Bool

        @Environment(\.isEnabled) private var isEnabled
        @State private var isHovered = false

        var body: some View {
            configuration.label
                .font(.system(size: isSmall ? 11.5 : 12.5, weight: .semibold))
                .labelStyle(.titleAndIcon)
                .foregroundStyle(Color.black.opacity(isEnabled ? 0.9 : 0.5))
                .padding(.horizontal, isSmall ? 11 : 14)
                .frame(height: isSmall ? 26 : CognifyDesign.Metrics.controlHeight)
                .background(Capsule().fill(CognifyDesign.Palette.silver.opacity(isEnabled ? (isHovered ? 1 : 0.92) : 0.35)))
                .overlay(Capsule().strokeBorder(Color.white.opacity(isHovered && isEnabled ? 0.6 : 0.3), lineWidth: 1))
                .scaleEffect(configuration.isPressed ? 0.97 : 1)
                .contentShape(Capsule())
                .onHover { isHovered = $0 }
                .animation(.easeOut(duration: 0.12), value: isHovered)
                .animation(.easeOut(duration: 0.08), value: configuration.isPressed)
                .pointingHandCursorOnHover()
        }
    }
}

/// A secondary action: a Liquid Glass capsule (graphite on older systems) with silver text.
struct CognifyGlassCapsuleButtonStyle: ButtonStyle {
    var isSmall = false

    func makeBody(configuration: Configuration) -> some View {
        CognifyGlassCapsule(configuration: configuration, isSmall: isSmall)
    }

    private struct CognifyGlassCapsule: View {
        let configuration: ButtonStyleConfiguration
        let isSmall: Bool

        @Environment(\.isEnabled) private var isEnabled

        var body: some View {
            configuration.label
                .font(.system(size: isSmall ? 11.5 : 12.5, weight: .semibold))
                .labelStyle(.titleAndIcon)
                .foregroundStyle(isEnabled ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.tertiaryText)
                .padding(.horizontal, isSmall ? 10 : 13)
                .frame(height: isSmall ? 26 : CognifyDesign.Metrics.controlHeight)
                .glassControl(in: Capsule())
                .opacity(configuration.isPressed ? 0.75 : 1)
                .contentShape(Capsule())
                .pointingHandCursorOnHover()
        }
    }
}
