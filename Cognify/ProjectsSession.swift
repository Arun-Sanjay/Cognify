//
//  ProjectsSession.swift
//  Cognify
//
//  Phase 6 on the app side: the user's projects, each project's materials
//  and lessons, the lessons being prepared in the background, and which
//  lesson each chat is playing. Like CanvasSession it is one source of truth
//  for several views (the window's sidebar and project page, the island's
//  prep chip, the lesson controls); the coordinator owns it and forwards the
//  bridge's events to it. The bridge owns the data (projects are folders in
//  ~/Documents/Cognify/projects); this keeps the app's copy and runs the
//  commands.
//
//  It also tells the user when a prep needs them or is done (a macOS
//  notification; permission is asked the first time a prep starts), and
//  opens a cited material at its page (MaterialViewerWindow).
//

import AppKit
import Combine
import Foundation
import UserNotifications

@MainActor
final class ProjectsSession: ObservableObject {
    /// A prepared lesson's details (get_lesson): any of them can be missing while it's prepared.
    struct LessonDetails {
        let lesson: Lesson?
        let plan: LessonPlan?
        let job: PrepJob?
    }

    /// Every project, by name.
    @Published private(set) var projects: [ProjectSummary] = []
    /// Whether `projects` has come from the bridge yet. Until then it's empty
    /// for every subject, so a missing one can't be told from one not loaded
    /// (the full window waits for this before leaving a restored subject page).
    @Published private(set) var hasLoadedProjects = false
    /// Each project's materials, once something asked for them (kept current by material_updated).
    @Published private(set) var materialsByProjectID: [String: [StoredMaterial]] = [:]
    /// Each project's lessons, once something asked for them (kept current by prep_updated).
    @Published private(set) var lessonsByProjectID: [String: [LessonSummary]] = [:]
    /// Every prep job: running, then waiting for the user, then queued, then finished (newest first).
    @Published private(set) var prepJobs: [PrepJob] = []
    /// The lesson each chat is playing, for the chats asked about (the active chat, a project's chats on its page).
    @Published private(set) var lessonProgressBySessionID: [String: LessonProgress] = [:]
    /// Prepared lessons loaded for the lesson controls (unit titles) and plan views, by `lessonKey`.
    @Published private(set) var preparedLessonsByKey: [String: Lesson] = [:]
    @Published private(set) var activeChatSessionID: String?
    /// The last command that failed, for the project page (nil once something succeeds or it's dismissed).
    @Published private(set) var problemMessage: String?
    /// The full window should show this project's page (a notification or the island's prep chip asked).
    /// The window's view clears it once it shows the page.
    @Published var requestedProjectPageID: String?

    /// The bridge sent back a changed chat (moved in or out of a project, its project renamed):
    /// the coordinator takes it like a chat_updated event.
    var onChatSummaryChanged: ((CompanionChatSummary) -> Void)?
    /// Brings up the full window (the app delegate owns it and can set this).
    /// Unset, a "reopen" of the app does it instead (see requestProjectPage).
    var onShowFullWindow: (() -> Void)?
    /// A lesson control (play, pause, next, a jump…) is about to go to the bridge for this chat.
    /// The coordinator stops the voice there at once: the bridge stops sending
    /// the unit, but audio already sent would otherwise play on for seconds.
    var onLessonControlWillRun: ((_ action: LessonControlAction, _ sessionID: String) -> Void)?

    private let claudeBridgeClient: ClaudeBridgeClient
    private let prepNotifier = PrepNotifier()
    /// Each job's status as last seen, so a notification goes out once per change and never for
    /// what was already so when the app (or the bridge) started.
    private var lastSeenPrepStatusByJobID: [String: PrepJobStatus] = [:]

    init(claudeBridgeClient: ClaudeBridgeClient) {
        self.claudeBridgeClient = claudeBridgeClient
        prepNotifier.onOpenProject = { [weak self] projectID in
            self?.requestProjectPage(projectID, showsFullWindow: true)
        }
        prepNotifier.start()
    }

    // MARK: - Derived

    func project(withID projectID: String?) -> ProjectSummary? {
        guard let projectID else { return nil }
        return projects.first { $0.projectId == projectID }
    }

    var activeChatLessonProgress: LessonProgress? {
        activeChatSessionID.flatMap { lessonProgressBySessionID[$0] }
    }

    /// The lesson the active chat is playing, once loaded (its units' titles).
    var activeChatLesson: Lesson? {
        guard let progress = activeChatLessonProgress else { return nil }
        return preparedLessonsByKey[Self.lessonKey(projectID: progress.projectId, lessonID: progress.lessonId)]
    }

    /// The prep the island shows: one Opus is working on, else one waiting for
    /// the user's approval, else the next in the queue.
    var prepJobForIsland: PrepJob? {
        prepJobs.first { $0.status.isRunning }
            ?? prepJobs.first { $0.status == .awaitingApproval }
            ?? prepJobs.first { $0.status == .queued }
    }

    /// The job preparing (or that prepared) this lesson, if the bridge still has it.
    func prepJob(forLessonID lessonID: String) -> PrepJob? {
        prepJobs.first { $0.lessonId == lessonID }
    }

    func unfinishedPrepJobs(inProject projectID: String) -> [PrepJob] {
        prepJobs.filter { $0.projectId == projectID && $0.status.isUnfinished }
    }

    func preparedLesson(projectID: String, lessonID: String) -> Lesson? {
        preparedLessonsByKey[Self.lessonKey(projectID: projectID, lessonID: lessonID)]
    }

    /// A chat that's part-way through this lesson (not finished), for "Resume".
    func sessionIDResumingLesson(_ lesson: LessonSummary, amongChats chats: [CompanionChatSummary]) -> String? {
        let candidateChatIDs = chats.filter { $0.projectId == lesson.projectId }.map(\.sessionId)
        // The active chat first: resuming there doesn't switch chats.
        let orderedChatIDs = candidateChatIDs.filter { $0 == activeChatSessionID } + candidateChatIDs.filter { $0 != activeChatSessionID }
        return orderedChatIDs.first { sessionID in
            guard let progress = lessonProgressBySessionID[sessionID] else { return false }
            return progress.lessonId == lesson.lessonId && progress.state != .finished
        }
    }

    private static func lessonKey(projectID: String, lessonID: String) -> String {
        "\(projectID)/\(lessonID)"
    }

    func dismissProblem() { problemMessage = nil }

    // MARK: - Lifecycle

    /// The bridge started (or restarted): everything is loaded again.
    func bridgeDidBecomeReady() async {
        do {
            setProjects(try await claudeBridgeClient.listProjects())
            hasLoadedProjects = true
            let loadedPrepJobs = try await claudeBridgeClient.listPrepJobs()
            // What's already so isn't news: only changes from here on notify.
            for prepJob in loadedPrepJobs { lastSeenPrepStatusByJobID[prepJob.jobId] = prepJob.status }
            prepJobs = Self.sortedForDisplay(loadedPrepJobs)
        } catch {
            CognifyDebugLog.write("📚 Couldn't load projects: \(error.localizedDescription)")
        }
        // What was loaded before a restart may have changed meanwhile.
        for projectID in materialsByProjectID.keys { await loadMaterials(projectID: projectID) }
        for projectID in lessonsByProjectID.keys { await loadLessons(projectID: projectID) }
        if let activeChatSessionID { await loadLessonProgress(forChat: activeChatSessionID) }
    }

    /// A different chat is active: its lesson progress drives the lesson controls.
    func chatDidChange(to sessionID: String?) {
        guard sessionID != activeChatSessionID else { return }
        activeChatSessionID = sessionID
        guard let sessionID else { return }
        Task { await loadLessonProgress(forChat: sessionID) }
    }

    // MARK: - Bridge events

    func handleProjectUpdated(_ project: ProjectSummary) {
        upsertProject(project)
        // A material that left the project (removed elsewhere, or its file
        // deleted from a linked folder) has no event of its own; the project's
        // count, read from the same index, says so. A loaded list is read again.
        if let loadedMaterials = materialsByProjectID[project.projectId], loadedMaterials.count != project.materialCount {
            Task { await loadMaterials(projectID: project.projectId) }
        }
    }

    func handleMaterialUpdated(_ material: StoredMaterial, inProject projectID: String) {
        // Only kept for projects something has loaded; the rest load fresh when asked.
        guard materialsByProjectID[projectID] != nil else { return }
        upsertMaterials([material], inProject: projectID)
    }

    func handlePrepUpdated(_ prepJob: PrepJob) {
        let previouslySeenStatus = lastSeenPrepStatusByJobID[prepJob.jobId]
        lastSeenPrepStatusByJobID[prepJob.jobId] = prepJob.status
        upsertPrepJob(prepJob)
        if previouslySeenStatus != prepJob.status {
            notifyIfTheUserShouldKnow(prepJob)
            // Claude queued this one from a chat: the first prep can come without the sheet asking.
            if previouslySeenStatus == nil { prepNotifier.requestPermissionIfNotYetAsked() }
        }
        updateLessonSummary(for: prepJob, statusChanged: previouslySeenStatus != prepJob.status)
    }

    func handleLessonProgress(_ lessonProgress: LessonProgress?, inChat sessionID: String) {
        setLessonProgress(lessonProgress, forChat: sessionID)
    }

    // MARK: - Projects

    /// Creates a project (a name that's taken gets " 2"); nil when it failed.
    func createProject(named name: String) async -> ProjectSummary? {
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedName.isEmpty else { return nil }
        do {
            let createdProject = try await claudeBridgeClient.createProject(name: trimmedName)
            upsertProject(createdProject)
            materialsByProjectID[createdProject.projectId] = []
            lessonsByProjectID[createdProject.projectId] = []
            problemMessage = nil
            return createdProject
        } catch {
            problemMessage = "Couldn't create the subject: \(error.localizedDescription)"
            return nil
        }
    }

    /// Renames the project's folder. Its chats' folders move with it, so they're listed again.
    func renameProject(_ projectID: String, to newName: String) async {
        let trimmedName = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedName.isEmpty, project(withID: projectID)?.name != trimmedName else { return }
        do {
            upsertProject(try await claudeBridgeClient.updateProject(projectID: projectID, name: trimmedName))
            problemMessage = nil
            await refreshChats(inProject: projectID)
        } catch {
            problemMessage = "Couldn't rename the subject: \(error.localizedDescription)"
        }
    }

    /// Saves instructions.md; false when it couldn't be saved.
    @discardableResult
    func saveInstructions(_ instructions: String, forProject projectID: String) async -> Bool {
        do {
            upsertProject(try await claudeBridgeClient.updateProject(projectID: projectID, instructions: instructions))
            return true
        } catch {
            problemMessage = "Couldn't save the instructions: \(error.localizedDescription)"
            return false
        }
    }

    /// - Parameter modelAlias: "sonnet", "opus" or "haiku"; nil to use the app's model.
    func setDefaultModel(_ modelAlias: String?, forProject projectID: String) async {
        do {
            upsertProject(try await claudeBridgeClient.updateProject(projectID: projectID, defaultModel: .some(modelAlias)))
        } catch {
            problemMessage = "Couldn't change the subject's model: \(error.localizedDescription)"
        }
    }

    /// Moves a chat into a project, or out of any (nil). The coordinator gets the moved chat.
    func moveChat(_ sessionID: String, toProject projectID: String?) async {
        do {
            let movedChat = try await claudeBridgeClient.moveChat(sessionID: sessionID, projectID: projectID)
            onChatSummaryChanged?(movedChat)
            // The projects' chat counts changed.
            setProjects(try await claudeBridgeClient.listProjects())
        } catch {
            problemMessage = "Couldn't move the chat: \(error.localizedDescription)"
        }
    }

    /// Asks the full window to show a project's page.
    /// - Parameter showsFullWindow: also bring the window up, when the caller can't (a notification).
    func requestProjectPage(_ projectID: String, showsFullWindow: Bool = false) {
        requestedProjectPageID = projectID
        guard showsFullWindow else { return }
        if let onShowFullWindow { return onShowFullWindow() }
        // The full window belongs to the app delegate. Opening Cognify's own
        // bundle while it runs sends it a "reopen" (like clicking its Dock
        // icon), which the app delegate answers by showing the window when
        // none is visible; the window's view then shows the requested page.
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: NSWorkspace.OpenConfiguration()) { _, error in
            if let error { CognifyDebugLog.write("📚 Couldn't bring the Cognify window up: \(error.localizedDescription)") }
        }
    }

    // MARK: - Materials

    func loadMaterials(projectID: String) async {
        do {
            materialsByProjectID[projectID] = Self.sortedForDisplay(try await claudeBridgeClient.listMaterials(projectID: projectID))
        } catch {
            problemMessage = "Couldn't list the materials: \(error.localizedDescription)"
        }
    }

    /// Files are copied into the project and indexed in the background; a
    /// folder (an Obsidian vault folder) is linked and indexed in place.
    func addMaterials(from fileURLs: [URL], toProject projectID: String) async {
        var filePaths: [String] = []
        var folderURLs: [URL] = []
        for fileURL in fileURLs where fileURL.isFileURL && !fileURL.lastPathComponent.hasPrefix(".") {
            let isFolder = (try? fileURL.resourceValues(forKeys: [.isDirectoryKey, .isPackageKey])).map { $0.isDirectory == true && $0.isPackage != true } ?? false
            if isFolder { folderURLs.append(fileURL) } else { filePaths.append(fileURL.path) }
        }
        do {
            if !filePaths.isEmpty {
                upsertMaterials(try await claudeBridgeClient.addMaterials(projectID: projectID, filePaths: filePaths), inProject: projectID)
            }
            for folderURL in folderURLs {
                upsertMaterials(try await claudeBridgeClient.linkFolder(projectID: projectID, folderPath: folderURL.path), inProject: projectID)
            }
            problemMessage = nil
        } catch {
            problemMessage = "Couldn't add that: \(error.localizedDescription)"
        }
    }

    func linkFolder(_ folderURL: URL, toProject projectID: String) async {
        await addMaterials(from: [folderURL], toProject: projectID)
    }

    func removeMaterial(_ materialID: String, fromProject projectID: String) async {
        let materialsBefore = materialsByProjectID[projectID]
        materialsByProjectID[projectID]?.removeAll { $0.materialId == materialID }
        do {
            try await claudeBridgeClient.removeMaterial(projectID: projectID, materialID: materialID)
        } catch {
            materialsByProjectID[projectID] = materialsBefore
            problemMessage = "Couldn't remove it: \(error.localizedDescription)"
        }
    }

    // MARK: - Citations

    /// A citation chip was clicked in a chat of this project: its material opens at the page.
    func openCitation(_ citation: MaterialCitation, inProject projectID: String?) {
        guard let projectID else {
            Self.showProblemAlert(
                title: "Can't open “\(citation.label.isEmpty ? citation.materialID : citation.label)”",
                detail: "This chat isn't in a subject any more, so its sources aren't here. Move it back into its subject to open them."
            )
            return
        }
        openMaterial(citation.materialID, inProject: projectID, pageNumber: citation.pageNumber)
    }

    /// Opens a material at a page (1 when nil): PDFs at the page, other kinds as that page's text.
    func openMaterial(_ materialID: String, inProject projectID: String, pageNumber: Int?) {
        let requestedPageNumber = max(1, pageNumber ?? 1)
        Task {
            do {
                let (material, page) = try await claudeBridgeClient.getMaterialPage(projectID: projectID, materialID: materialID, pageNumber: requestedPageNumber)
                MaterialViewerWindowController.shared.show(material: material, pageNumber: requestedPageNumber, page: page)
            } catch {
                // The page's text is extra; the file itself is enough to open.
                if let knownMaterial = materialsByProjectID[projectID]?.first(where: { $0.materialId == materialID }) {
                    MaterialViewerWindowController.shared.show(material: knownMaterial, pageNumber: requestedPageNumber, page: nil)
                } else {
                    Self.showProblemAlert(title: "Can't open that source", detail: error.localizedDescription)
                }
            }
        }
    }

    /// The user clicked something that can't work: say why (they're looking at it).
    private static func showProblemAlert(title: String, detail: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = detail
        alert.alertStyle = .informational
        // The island never activates Cognify; an alert needs it to take the click.
        NSApp.activate()
        alert.runModal()
    }

    // MARK: - Lessons and prep

    func loadLessons(projectID: String) async {
        do {
            lessonsByProjectID[projectID] = Self.sortedForDisplay(try await claudeBridgeClient.listLessons(projectID: projectID))
        } catch {
            problemMessage = "Couldn't list the lessons: \(error.localizedDescription)"
        }
    }

    /// Everything a project page shows: materials, lessons, and which of its chats are mid-lesson.
    func loadProjectPage(projectID: String, chatSessionIDs: [String]) async {
        async let materialsLoaded: Void = loadMaterials(projectID: projectID)
        async let lessonsLoaded: Void = loadLessons(projectID: projectID)
        _ = await (materialsLoaded, lessonsLoaded)
        for sessionID in chatSessionIDs.prefix(Self.maximumChatsCheckedForLessonProgress) {
            await loadLessonProgress(forChat: sessionID)
        }
    }

    /// A project page checks at most this many of its chats for a lesson to resume.
    private static let maximumChatsCheckedForLessonProgress = 40

    func lessonDetails(projectID: String, lessonID: String) async -> LessonDetails? {
        do {
            let (lesson, plan, job) = try await claudeBridgeClient.getLesson(projectID: projectID, lessonID: lessonID)
            if let lesson { preparedLessonsByKey[Self.lessonKey(projectID: projectID, lessonID: lessonID)] = lesson }
            if let job { upsertPrepJob(job) }
            return LessonDetails(lesson: lesson, plan: plan, job: job)
        } catch {
            problemMessage = "Couldn't open the lesson: \(error.localizedDescription)"
            return nil
        }
    }

    /// Queues a lesson to prepare in the background; nil when it couldn't be queued.
    func startPrep(
        projectID: String,
        taskType: PrepTaskType,
        request: String,
        focus: String?,
        materialIDs: [String]?,
        verifyPlan: Bool
    ) async -> PrepJob? {
        // Asked once, when the user first starts a prep: that's when a "ready" notification makes sense.
        prepNotifier.requestPermissionIfNotYetAsked()
        do {
            let queuedJob = try await claudeBridgeClient.startPrep(
                projectID: projectID,
                taskType: taskType,
                request: request,
                focus: focus,
                materialIDs: materialIDs,
                verifyPlan: verifyPlan
            )
            lastSeenPrepStatusByJobID[queuedJob.jobId] = lastSeenPrepStatusByJobID[queuedJob.jobId] ?? queuedJob.status
            upsertPrepJob(queuedJob)
            problemMessage = nil
            await loadLessons(projectID: projectID)
            return queuedJob
        } catch {
            problemMessage = "Couldn't start preparing: \(error.localizedDescription)"
            return nil
        }
    }

    /// Prepares the lesson from the user's edited plan; false when the bridge refused it.
    func approvePlan(_ plan: LessonPlan, forJob jobID: String) async -> Bool {
        do {
            let continuedJob = try await claudeBridgeClient.approvePrepPlan(jobID: jobID, plan: plan)
            lastSeenPrepStatusByJobID[continuedJob.jobId] = continuedJob.status
            upsertPrepJob(continuedJob)
            updateLessonSummary(for: continuedJob, statusChanged: true)
            problemMessage = nil
            return true
        } catch {
            problemMessage = "Couldn't approve the plan: \(error.localizedDescription)"
            return false
        }
    }

    func cancelPrep(_ jobID: String) async {
        do {
            let cancelledJob = try await claudeBridgeClient.cancelPrep(jobID: jobID)
            lastSeenPrepStatusByJobID[cancelledJob.jobId] = cancelledJob.status
            upsertPrepJob(cancelledJob)
            updateLessonSummary(for: cancelledJob, statusChanged: true)
        } catch {
            problemMessage = "Couldn't cancel it: \(error.localizedDescription)"
        }
    }

    /// A failed or cancelled prep, queued again with the same request.
    func prepareAgain(_ prepJob: PrepJob) async {
        _ = await startPrep(
            projectID: prepJob.projectId,
            taskType: prepJob.taskType,
            request: prepJob.request,
            focus: prepJob.focus,
            materialIDs: prepJob.materialIds,
            verifyPlan: prepJob.verifyPlan
        )
    }

    // MARK: - Playing lessons

    /// Plays a prepared lesson: in the chat that was part-way through it
    /// (resuming), in the active chat when it's an empty chat of this
    /// project, or in a new chat of the project named after the lesson.
    /// Returns false when it couldn't start.
    func playLesson(_ lesson: LessonSummary, companionCoordinator: CompanionCoordinator) async -> Bool {
        if let resumingSessionID = sessionIDResumingLesson(lesson, amongChats: companionCoordinator.chatSummaries) {
            await companionCoordinator.openChat(sessionID: resumingSessionID)
            guard companionCoordinator.activeChatSessionID == resumingSessionID else { return false }
            return await controlLesson(.play, inChat: resumingSessionID)
        }

        let activeChat = companionCoordinator.activeChatSummary
        let activeChatCanTakeLesson = activeChat?.projectId == lesson.projectId
            && companionCoordinator.activeChatMessages.isEmpty
            && activeChat.map { lessonProgressBySessionID[$0.sessionId] == nil } == true
        let lessonChatSessionID: String
        if let activeChat, activeChatCanTakeLesson {
            lessonChatSessionID = activeChat.sessionId
        } else {
            let chatBeforeCreating = companionCoordinator.activeChatSessionID
            await companionCoordinator.createNewChat(inProject: lesson.projectId)
            guard let createdChatSessionID = companionCoordinator.activeChatSessionID,
                  createdChatSessionID != chatBeforeCreating else {
                problemMessage = "Couldn't make a chat for the lesson."
                return false
            }
            lessonChatSessionID = createdChatSessionID
            await companionCoordinator.renameChat(sessionID: createdChatSessionID, to: lesson.title)
        }

        do {
            let progress = try await claudeBridgeClient.startLesson(sessionID: lessonChatSessionID, projectID: lesson.projectId, lessonID: lesson.lessonId)
            setLessonProgress(progress, forChat: lessonChatSessionID)
            problemMessage = nil
            return true
        } catch {
            problemMessage = "Couldn't start the lesson: \(error.localizedDescription)"
            return false
        }
    }

    /// The lesson controls: play, pause, previous, next, jump to a unit, stop.
    func controlActiveChatLesson(_ action: LessonControlAction, unitIndex: Int? = nil) {
        guard let activeChatSessionID else { return }
        Task { await controlLesson(action, inChat: activeChatSessionID, unitIndex: unitIndex) }
    }

    @discardableResult
    private func controlLesson(_ action: LessonControlAction, inChat sessionID: String, unitIndex: Int? = nil) async -> Bool {
        onLessonControlWillRun?(action, sessionID)
        do {
            let progress = try await claudeBridgeClient.lessonControl(sessionID: sessionID, action: action, unitIndex: unitIndex)
            setLessonProgress(progress, forChat: sessionID)
            return true
        } catch {
            problemMessage = "Couldn't \(action.rawValue) the lesson: \(error.localizedDescription)"
            return false
        }
    }

    private func loadLessonProgress(forChat sessionID: String) async {
        guard let progress = try? await claudeBridgeClient.getLessonProgress(sessionID: sessionID) else {
            // No lesson there (or a bridge from before Phase 6, which doesn't know the command).
            if lessonProgressBySessionID[sessionID] != nil { lessonProgressBySessionID[sessionID] = nil }
            return
        }
        setLessonProgress(progress, forChat: sessionID)
    }

    private func setLessonProgress(_ progress: LessonProgress?, forChat sessionID: String) {
        guard lessonProgressBySessionID[sessionID] != progress else { return }
        lessonProgressBySessionID[sessionID] = progress
        // The controls show the units by title: load the lesson the first time it's seen.
        guard let progress,
              preparedLessonsByKey[Self.lessonKey(projectID: progress.projectId, lessonID: progress.lessonId)] == nil else { return }
        Task { _ = await lessonDetails(projectID: progress.projectId, lessonID: progress.lessonId) }
    }

    // MARK: - Keeping the lists

    private func setProjects(_ loadedProjects: [ProjectSummary]) {
        projects = loadedProjects.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    private func upsertProject(_ project: ProjectSummary) {
        var updatedProjects = projects.filter { $0.projectId != project.projectId }
        updatedProjects.append(project)
        setProjects(updatedProjects)
    }

    private func upsertMaterials(_ changedMaterials: [StoredMaterial], inProject projectID: String) {
        var materials = materialsByProjectID[projectID] ?? []
        for changedMaterial in changedMaterials {
            if let existingIndex = materials.firstIndex(where: { $0.materialId == changedMaterial.materialId }) {
                materials[existingIndex] = changedMaterial
            } else {
                materials.append(changedMaterial)
            }
        }
        materialsByProjectID[projectID] = Self.sortedForDisplay(materials)
    }

    private func upsertPrepJob(_ prepJob: PrepJob) {
        var updatedJobs = prepJobs.filter { $0.jobId != prepJob.jobId }
        updatedJobs.append(prepJob)
        prepJobs = Self.sortedForDisplay(updatedJobs)
    }

    /// The lesson list follows its prep: its status in place, or the whole
    /// list again when the lesson is new to it or just became ready (unit count).
    private func updateLessonSummary(for prepJob: PrepJob, statusChanged: Bool) {
        guard let lessons = lessonsByProjectID[prepJob.projectId] else { return }
        guard let lessonIndex = lessons.firstIndex(where: { $0.lessonId == prepJob.lessonId }),
              prepJob.status != .ready else {
            if statusChanged || !lessons.contains(where: { $0.lessonId == prepJob.lessonId }) {
                Task { await loadLessons(projectID: prepJob.projectId) }
            }
            return
        }
        let listedLesson = lessons[lessonIndex]
        guard listedLesson.status != prepJob.status else { return }
        lessonsByProjectID[prepJob.projectId]?[lessonIndex] = LessonSummary(
            lessonId: listedLesson.lessonId,
            projectId: listedLesson.projectId,
            folderName: listedLesson.folderName,
            title: listedLesson.title,
            taskType: listedLesson.taskType,
            unitCount: max(listedLesson.unitCount, prepJob.unitsTotal),
            status: prepJob.status,
            createdAt: listedLesson.createdAt
        )
    }

    /// The bridge moved this project's chat folders (a rename): the coordinator gets their new paths.
    private func refreshChats(inProject projectID: String) async {
        guard let onChatSummaryChanged, let chats = try? await claudeBridgeClient.listChats() else { return }
        for chat in chats where chat.projectId == projectID {
            onChatSummaryChanged(chat)
        }
    }

    // MARK: Ordering

    private static func sortedForDisplay(_ prepJobs: [PrepJob]) -> [PrepJob] {
        func displayRank(_ status: PrepJobStatus) -> Int {
            switch status {
            case .planning, .preparing: 0
            case .awaitingApproval: 1
            case .queued: 2
            case .ready, .failed, .cancelled: 3
            }
        }
        return prepJobs.sorted { first, second in
            let firstRank = displayRank(first.status)
            let secondRank = displayRank(second.status)
            if firstRank != secondRank { return firstRank < secondRank }
            // The queue in its order; finished ones newest first.
            return firstRank == 2 ? first.createdAt < second.createdAt : first.updatedAt > second.updatedAt
        }
    }

    /// Newest lesson first.
    private static func sortedForDisplay(_ lessons: [LessonSummary]) -> [LessonSummary] {
        lessons.sorted { $0.createdAt > $1.createdAt }
    }

    /// The project's own files first, then linked folders' files; each by title.
    private static func sortedForDisplay(_ materials: [StoredMaterial]) -> [StoredMaterial] {
        materials.sorted { first, second in
            if (first.linkId == nil) != (second.linkId == nil) { return first.linkId == nil }
            return first.title.localizedStandardCompare(second.title) == .orderedAscending
        }
    }

    // MARK: - Notifications

    /// A prep that needs the user (its plan), or is done, or stopped: a macOS
    /// notification, since prep runs in the background while they do other things.
    private func notifyIfTheUserShouldKnow(_ prepJob: PrepJob) {
        let projectName = project(withID: prepJob.projectId)?.name ?? "your subject"
        let lessonTitle = prepJob.displayTitle
        switch prepJob.status {
        case .ready:
            let unitCountText = prepJob.unitsTotal == 1 ? "1 unit" : "\(prepJob.unitsTotal) units"
            prepNotifier.post(
                identifier: "prep-\(prepJob.jobId)-ready",
                title: "Lesson ready",
                body: "“\(lessonTitle)” is ready in \(projectName) (\(unitCountText)). Open the subject to start it.",
                projectID: prepJob.projectId
            )
        case .awaitingApproval:
            prepNotifier.post(
                identifier: "prep-\(prepJob.jobId)-plan",
                title: "Plan ready to check",
                body: "Check the plan for “\(lessonTitle)”, then approve it and Cognify prepares the lesson.",
                projectID: prepJob.projectId
            )
        case .failed:
            prepNotifier.post(
                identifier: "prep-\(prepJob.jobId)-failed",
                title: "Couldn't prepare “\(lessonTitle)”",
                body: prepJob.errorMessage ?? "Something went wrong while preparing it. You can try again from \(projectName).",
                projectID: prepJob.projectId
            )
        case .queued, .planning, .preparing, .cancelled:
            break
        }
    }
}

#if DEBUG
extension ProjectsSession {
    /// SwiftUI previews and render checks: the state as if the bridge had sent it.
    func loadPreviewState(
        projects previewProjects: [ProjectSummary],
        materialsByProjectID previewMaterials: [String: [StoredMaterial]],
        lessonsByProjectID previewLessons: [String: [LessonSummary]],
        prepJobs previewPrepJobs: [PrepJob],
        activeChatSessionID previewActiveChatSessionID: String?,
        lessonProgressBySessionID previewLessonProgress: [String: LessonProgress],
        preparedLessons previewPreparedLessons: [Lesson]
    ) {
        setProjects(previewProjects)
        hasLoadedProjects = true
        materialsByProjectID = previewMaterials
        lessonsByProjectID = previewLessons
        prepJobs = Self.sortedForDisplay(previewPrepJobs)
        activeChatSessionID = previewActiveChatSessionID
        lessonProgressBySessionID = previewLessonProgress
        for lesson in previewPreparedLessons {
            preparedLessonsByKey[Self.lessonKey(projectID: lesson.projectId, lessonID: lesson.lessonId)] = lesson
        }
    }
}
#endif

// MARK: - Prep notifications

/// Local notifications about prep, and what a click on one does (opens the project's page).
@MainActor
private final class PrepNotifier {
    var onOpenProject: ((String) -> Void)?

    private lazy var notificationCenterDelegate = PrepNotificationCenterDelegate { [weak self] projectID in
        self?.onOpenProject?(projectID)
    }
    private var hasAskedForPermissionThisLaunch = false

    /// UNUserNotificationCenter only works for an app bundle; outside one (a
    /// SwiftUI preview, a test binary) it raises, so notifications are off there.
    private let canUseNotifications = Bundle.main.bundleURL.pathExtension == "app" && Bundle.main.bundleIdentifier != nil

    /// The delegate must be set before a click on a notification can arrive (the app is launched by then).
    func start() {
        guard canUseNotifications else { return }
        UNUserNotificationCenter.current().delegate = notificationCenterDelegate
    }

    /// macOS asks the user once; afterwards this does nothing (they decide in System Settings).
    func requestPermissionIfNotYetAsked() {
        guard canUseNotifications, !hasAskedForPermissionThisLaunch else { return }
        hasAskedForPermissionThisLaunch = true
        Task {
            let notificationCenter = UNUserNotificationCenter.current()
            guard await notificationCenter.notificationSettings().authorizationStatus == .notDetermined else { return }
            do {
                let isAllowed = try await notificationCenter.requestAuthorization(options: [.alert, .sound])
                CognifyDebugLog.write("📚 Prep notifications \(isAllowed ? "allowed" : "not allowed")")
            } catch {
                CognifyDebugLog.write("📚 Couldn't ask for notifications: \(error.localizedDescription)")
            }
        }
    }

    func post(identifier: String, title: String, body: String, projectID: String) {
        guard canUseNotifications else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        // One thread per project in Notification Center.
        content.threadIdentifier = projectID
        content.userInfo = [PrepNotificationCenterDelegate.projectIDUserInfoKey: projectID]
        let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request) { error in
            if let error { CognifyDebugLog.write("📚 Couldn't post a prep notification: \(error.localizedDescription)") }
        }
    }
}

/// UNUserNotificationCenter calls its delegate on a queue of its own, so this
/// isn't on the main actor; it only reads the project out of a clicked
/// notification and hands it to the main actor.
nonisolated private final class PrepNotificationCenterDelegate: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    static let projectIDUserInfoKey = "projectId"

    /// Set once in init and never changed (hence @unchecked Sendable).
    private let openProjectOnMainActor: @MainActor (String) -> Void

    init(openProject: @escaping @MainActor (String) -> Void) {
        openProjectOnMainActor = openProject
    }

    /// Shown even while Cognify is the active app (the full window is often open).
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let projectID = response.notification.request.content.userInfo[Self.projectIDUserInfoKey] as? String
        completionHandler()
        guard let projectID, response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let openProject = openProjectOnMainActor
        Task { @MainActor in openProject(projectID) }
    }
}
