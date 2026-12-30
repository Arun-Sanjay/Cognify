//
//  ClaudeBridgeClient.swift
//  Cognify
//
//  Launches and talks to the Claude bridge (bridge/ in the repo): a
//  long-running Node process that runs Claude Code through the Claude Agent
//  SDK on the user's Claude subscription login. The bridge is started once
//  and kept warm for the app's lifetime so no message pays process start-up.
//
//  Transport is newline-delimited JSON over the child's stdin/stdout (see
//  bridge/src/protocol.ts for the full protocol). Using the child's pipes
//  rather than a socket means there is no port to manage, and the bridge
//  exits on its own when the app quits because its stdin closes.
//

import Combine
import Foundation

// MARK: - Protocol Types (mirror bridge/src/protocol.ts)

struct CompanionChatSummary: Codable, Identifiable, Equatable {
    let sessionId: String
    let displayTitle: String
    let folderPath: String
    let createdAt: String
    let updatedAt: String
    /// The last message as one plain line; nil for an empty chat.
    let previewText: String?
    /// "user" or "assistant"; nil for an empty chat.
    let lastMessageRole: String?
    let lastMessageAt: String?
    /// When the user last had this chat on screen.
    let lastReadAt: String
    /// The newest screenshot's display-1 image, for the row thumbnail.
    let latestScreenshotPath: String?
    /// The project the chat belongs to (its folder is in that project's chats/), or nil. Phase 6.
    /// Optional on the wire too: a bridge from before Phase 6 doesn't send it.
    let projectId: String?

    var id: String { sessionId }

    /// A reply arrived that the user hasn't seen (ISO 8601 UTC strings compare in time order).
    var hasUnreadReply: Bool {
        guard lastMessageRole == "assistant", let lastMessageAt else { return false }
        return lastMessageAt > lastReadAt
    }
}

struct CompanionChatMessage: Codable, Identifiable, Equatable {
    /// Local identity for SwiftUI lists only; not part of the wire format.
    let id = UUID()
    let role: String
    let text: String
    let inputMode: String?
    let completionStatus: String?
    /// User message: screenshots attached with the screenshot chord (fn+S). Reply: screenshots Claude took.
    var screenshotNumbers: [Int]?
    /// Reply: canvases Claude drew on (shown as chips that reopen them).
    var canvasNumbers: [Int]? = nil
    let timestamp: String
    /// A lesson turn's narration: the unit it presented (Phase 6).
    var lessonUnitId: String? = nil

    var isFromUser: Bool { role == "user" }

    private enum CodingKeys: String, CodingKey {
        case role, text, inputMode, completionStatus, screenshotNumbers, canvasNumbers, timestamp, lessonUnitId
    }
}

/// A rectangle in AppKit global screen coordinates (points, origin bottom-left of the main display).
struct ScreenFrame: Codable, Equatable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double

    init(_ rect: CGRect) {
        x = rect.origin.x
        y = rect.origin.y
        width = rect.width
        height = rect.height
    }

    var rect: CGRect { CGRect(x: x, y: y, width: width, height: height) }
}

/// One display's image within a capture; the JPEG waits in the staging folder.
struct CapturedDisplayImage: Codable, Equatable {
    let stagedFilePath: String
    var isCursorDisplay: Bool
    let displayName: String
    let pixelWidth: Int
    let pixelHeight: Int
    let frame: ScreenFrame
}

/// Every display captured at one moment; the bridge stores it as one numbered screenshot.
struct CapturedScreenSet: Codable, Equatable {
    let capturedAt: String
    let displays: [CapturedDisplayImage]
}

struct StoredScreenshotDisplay: Codable, Equatable {
    let fileName: String
    let isCursorDisplay: Bool
    let displayName: String
}

struct StoredScreenshot: Codable, Equatable {
    let number: Int
    let createdAt: String
    /// "manual" (the screenshot chord, fn+S) or "claude" (take_screenshot).
    let source: String
    let description: String?
    let displays: [StoredScreenshotDisplay]
}

/// Claude's point_at, already converted to AppKit global coordinates by the bridge.
struct CompanionPointAtEvent: Codable, Equatable {
    let sessionId: String
    let turnId: String
    let screenshotNumber: Int
    let x: Double
    let y: Double
    let displayFrame: ScreenFrame
    let label: String
}

/// One step of a Quick Step Guide (bridge/src/protocol.ts GuideStep).
struct GuideStep: Codable, Identifiable, Equatable {
    /// "s1", "s2"…: never reused within a guide. Not shown to the user; a step is "step 2" by position.
    let id: String
    var text: String
    /// The visible label of the control the step is about ("Sync"), or nil.
    var target: String?
    var done: Bool
    /// "claude" or "user": who last changed the text or target.
    let changedBy: String
    let changedAt: String
}

/// The active chat's living to-do list of steps to perform (see bridge/src/guideStore.ts).
struct QuickStepGuide: Codable, Identifiable, Equatable {
    let id: String
    let title: String
    let createdAt: String
    let updatedAt: String
    var steps: [GuideStep]

    /// The first step not ticked yet: what the user is on now.
    var currentStep: GuideStep? { steps.first { !$0.done } }
    var doneStepCount: Int { steps.filter(\.done).count }
    var isComplete: Bool { !steps.isEmpty && currentStep == nil }
    /// 0...1, for the progress ring.
    var progressFraction: Double { steps.isEmpty ? 0 : Double(doneStepCount) / Double(steps.count) }
}

/// An answer to a question asked from the guide, shown under its step.
struct GuideStepAnswer: Equatable {
    var text: String
    var isFinished: Bool

    /// Too long for the guide, or holds code: the guide says "Answered in the chat".
    var belongsInChat: Bool {
        text.count > CompanionCoordinator.guideAnswerMaximumCharacters || text.contains("```")
    }
}

struct GuideUpdatedEvent: Decodable {
    let sessionId: String
    let guide: QuickStepGuide?
    /// "claude" or "user".
    let changedBy: String
    /// Steps whose text or target changed (for the highlight).
    let changedStepIds: [String]
}

struct CompanionTurnLatency: Codable {
    let resolvedModel: String
    let modelAlias: String
    let inputMode: String
    let sessionWasColdStarted: Bool
    let firstTokenMilliseconds: Int?
    let firstSentenceMilliseconds: Int?
    let totalMilliseconds: Int
}

struct CompanionTurnFinishedEvent: Codable {
    let sessionId: String
    let turnId: String
    /// "completed", "interrupted", or "error".
    let completionStatus: String
    let fullText: String
    let errorMessage: String?
    let calledToolNames: [String]
    let latency: CompanionTurnLatency
}

// MARK: Canvas (bridge/src/canvasStore.ts)

struct CanvasBackgroundInfo: Codable, Equatable {
    /// "board", "screenshot" or "live".
    let kind: String
    let screenshotNumber: Int?
    let displayNumber: Int?
    let imagePixelWidth: Int?
    let imagePixelHeight: Int?
    /// The screenshot's image file (screenshot canvases).
    let imagePath: String?
    /// Live canvases: scene y runs down from the top of the main display, this tall.
    let mainDisplayHeight: Double?
}

struct CanvasSummary: Codable, Equatable, Identifiable {
    let number: Int
    let title: String
    let background: CanvasBackgroundInfo
    /// "dark" (boards) or "light" (over a screenshot or the screen).
    let theme: String
    /// "claude" or "user".
    let createdBy: String
    let updatedAt: String

    var id: Int { number }
    var isLive: Bool { background.kind == "live" }
}

/// Claude opened, changed or closed a canvas, at this place in its reply.
/// Skeletons and scenes stay raw JSON: they go straight into the page.
struct CanvasEvent {
    enum Change {
        /// `userChangesThrough`: the newest of the app's user-change numbers these skeletons include (save_canvas.userChangeSequence).
        case opened(CanvasSummary, sceneJSON: String?, skeletonsJSON: String, userChangesThrough: Int)
        case changed(canvasNumber: Int, skeletonsJSON: String, revealIDs: [String], userChangesThrough: Int)
        case closed(canvasNumber: Int)
    }
    let sessionID: String
    /// The reply it came from (nil: not from a reply).
    let turnID: String?
    let change: Change
}

// MARK: Projects, materials, prep and lessons (Phase 6; docs/phase6-spec.md)
//
// Mirrors of the protocol types the app reads. String unions become enums so
// the views switch over them exhaustively; the values are fixed by
// bridge/src/protocol.ts.

/// A project: a folder in ~/Documents/Cognify/projects that groups chats and
/// holds instructions, materials and lessons.
struct ProjectSummary: Codable, Identifiable, Equatable {
    let projectId: String
    /// The folder name, which is also the name the user sees.
    let name: String
    let folderPath: String
    let createdAt: String
    let updatedAt: String
    /// instructions.md: how to teach this subject, the user's level, exam focus.
    let instructions: String
    /// "sonnet", "opus" or "haiku"; nil: the app's model.
    let defaultModel: String?
    let materialCount: Int
    let chatCount: Int
    let lessonCount: Int

    var id: String { projectId }
}

enum MaterialKind: String, Codable {
    case pdf
    case slides
    case document
    case note
    case image
    case drawing
}

enum MaterialIndexingStatus: String, Codable {
    case indexing
    case indexed
    case failed
}

/// A file the project's chats can search and cite (copied into materials/,
/// or found in a linked folder and indexed in place).
struct StoredMaterial: Codable, Identifiable, Equatable {
    /// "m1", "m2"… per project, never reused. Citations name it: cite:m3?page=245.
    let materialId: String
    /// Shown to the user and in citations.
    let title: String
    let fileName: String
    /// Absolute path of the file (in materials/, or inside a linked folder).
    let filePath: String
    /// Set for files found in a linked folder.
    let linkId: String?
    let kind: MaterialKind
    let pageCount: Int
    let status: MaterialIndexingStatus
    let errorMessage: String?
    let sourceSize: Int
    let sourceModifiedAt: String
    let indexedAt: String?

    var id: String { materialId }
}

/// One page, slide or section of a material's extracted text.
struct MaterialPage: Codable, Equatable {
    /// 1-based page, slide or section number.
    let number: Int
    /// What a citation calls it: "p. 245", "slide 12", "§ Slow start".
    let label: String
    let text: String
}

enum PrepTaskType: String, Codable, CaseIterable, Identifiable {
    /// Teach me a topic.
    case explain
    /// Guide me through doing something in an app.
    case work
    /// Help me improve or fix something I made.
    case edit

    var id: String { rawValue }
}

enum LessonUnitType: String, Codable, CaseIterable, Identifiable {
    /// Narration with a canvas built in sync.
    case concept
    /// Guide steps with targets in a real app, plus narration.
    case walkthrough
    /// Questions with a rubric.
    case check
    /// Reserved for Phase 7 (lecture scenes).
    case video

    var id: String { rawValue }
}

/// Where a unit's content comes from: a material and a page of it.
struct LessonSourceReference: Codable, Equatable, Hashable {
    let materialId: String
    let title: String
    let pageNumber: Int
    let pageLabel: String
}

/// One unit of a lesson plan (what the user checks and edits before preparation).
struct LessonPlanUnit: Codable, Identifiable, Equatable {
    /// "u1", "u2"… stable through plan edits.
    let unitId: String
    var type: LessonUnitType
    var title: String
    /// What this unit covers and how (one or two sentences).
    var focus: String
    var sources: [LessonSourceReference]
    var estimatedMinutes: Int

    var id: String { unitId }
}

struct LessonPlan: Codable, Equatable {
    var title: String
    var summary: String
    var units: [LessonPlanUnit]
}

struct ConceptUnit: Codable, Equatable {
    let unitId: String
    let title: String
    let sources: [LessonSourceReference]
    /// Spoken-style narration with canvas markers.
    let narration: String
}

struct WalkthroughStep: Codable, Equatable {
    let text: String
    let target: String?
}

struct WalkthroughUnit: Codable, Equatable {
    let unitId: String
    let title: String
    let sources: [LessonSourceReference]
    /// The app the steps are done in ("Obsidian").
    let appName: String
    let narration: String
    let steps: [WalkthroughStep]
}

struct CheckQuestion: Codable, Equatable, Identifiable {
    let questionId: String
    let question: String
    let idealAnswer: String
    /// What a right answer must contain, point by point.
    let rubric: [String]
    let hints: [String]
    let commonMistakes: [String]
    /// A different way to explain it when the answer is wrong.
    let otherAngle: String

    var id: String { questionId }
}

struct CheckUnit: Codable, Equatable {
    let unitId: String
    let title: String
    let sources: [LessonSourceReference]
    let questions: [CheckQuestion]
}

/// Phase 7 fills in the scene; the app only needs to know the unit is there.
struct VideoSceneUnit: Codable, Equatable {
    let unitId: String
    let title: String
    let sources: [LessonSourceReference]
}

/// A prepared lesson's unit, decoded by its "type".
enum LessonUnit: Decodable, Equatable, Identifiable {
    case concept(ConceptUnit)
    case walkthrough(WalkthroughUnit)
    case check(CheckUnit)
    case video(VideoSceneUnit)
    /// A unit type this app doesn't know (a later phase's): shown by title, never played here.
    case unsupported(unitID: String, type: String, title: String)

    private enum CodingKeys: String, CodingKey {
        case unitId, type, title
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let typeName = try container.decode(String.self, forKey: .type)
        switch LessonUnitType(rawValue: typeName) {
        case .concept: self = .concept(try ConceptUnit(from: decoder))
        case .walkthrough: self = .walkthrough(try WalkthroughUnit(from: decoder))
        case .check: self = .check(try CheckUnit(from: decoder))
        case .video: self = .video(try VideoSceneUnit(from: decoder))
        case nil:
            self = .unsupported(
                unitID: try container.decode(String.self, forKey: .unitId),
                type: typeName,
                title: (try? container.decode(String.self, forKey: .title)) ?? typeName
            )
        }
    }

    var id: String { unitID }

    var unitID: String {
        switch self {
        case .concept(let unit): unit.unitId
        case .walkthrough(let unit): unit.unitId
        case .check(let unit): unit.unitId
        case .video(let unit): unit.unitId
        case .unsupported(let unitID, _, _): unitID
        }
    }

    var title: String {
        switch self {
        case .concept(let unit): unit.title
        case .walkthrough(let unit): unit.title
        case .check(let unit): unit.title
        case .video(let unit): unit.title
        case .unsupported(_, _, let title): title
        }
    }

    /// nil for a type this app doesn't know.
    var type: LessonUnitType? {
        switch self {
        case .concept: .concept
        case .walkthrough: .walkthrough
        case .check: .check
        case .video: .video
        case .unsupported: nil
        }
    }

    var sources: [LessonSourceReference] {
        switch self {
        case .concept(let unit): unit.sources
        case .walkthrough(let unit): unit.sources
        case .check(let unit): unit.sources
        case .video(let unit): unit.sources
        case .unsupported: []
        }
    }
}

/// A prepared lesson (lessons/<NNN Title>/lesson.json).
struct Lesson: Decodable, Equatable, Identifiable {
    let formatVersion: Int
    let lessonId: String
    let projectId: String
    /// Folder inside lessons/ ("003 TCP congestion control").
    let folderName: String
    let title: String
    let taskType: PrepTaskType
    let request: String
    let focus: String?
    let summary: String
    let createdAt: String
    let preparedAt: String?
    let units: [LessonUnit]

    var id: String { lessonId }
}

enum PrepJobStatus: String, Codable {
    case queued
    case planning
    /// The plan waits for the user to check and approve it.
    case awaitingApproval = "awaiting_approval"
    case preparing
    case ready
    case failed
    case cancelled

    /// Still going (or waiting its turn, or waiting for the user).
    var isUnfinished: Bool {
        switch self {
        case .queued, .planning, .awaitingApproval, .preparing: true
        case .ready, .failed, .cancelled: false
        }
    }

    /// Opus is working on it right now.
    var isRunning: Bool { self == .planning || self == .preparing }
}

struct LessonSummary: Codable, Identifiable, Equatable {
    let lessonId: String
    let projectId: String
    let folderName: String
    let title: String
    let taskType: PrepTaskType
    let unitCount: Int
    /// The prep job's status, or ready for a finished lesson.
    let status: PrepJobStatus
    let createdAt: String

    var id: String { lessonId }
}

/// One lesson being prepared in the background (queued, planning, waiting for approval, preparing…).
struct PrepJob: Codable, Identifiable, Equatable {
    let jobId: String
    let projectId: String
    let lessonId: String
    let lessonFolderName: String
    let taskType: PrepTaskType
    let request: String
    let focus: String?
    /// nil: every material in the project.
    let materialIds: [String]?
    /// Show the plan for approval before preparing the units.
    let verifyPlan: Bool
    let status: PrepJobStatus
    /// Units prepared so far / in the plan (0/0 while planning).
    let unitsDone: Int
    let unitsTotal: Int
    /// What it's doing now: "Planning", "Concept sheet", "Unit 3 of 7: Slow start".
    let currentActivity: String
    let createdAt: String
    let updatedAt: String
    let errorMessage: String?
    /// "user" (the prep sheet) or "claude" (queued from a chat).
    let queuedBy: String

    var id: String { jobId }

    /// The lesson's name: its folder without the number ("003 TCP congestion control" → "TCP congestion control"), else the request.
    var displayTitle: String {
        let folderTitle = lessonFolderName.drop(while: \.isNumber).trimmingCharacters(in: .whitespaces)
        return folderTitle.isEmpty ? request : folderTitle
    }
}

enum LessonPlaybackState: String, Codable {
    case notStarted = "not_started"
    case presenting
    case paused
    case waitingForAnswer = "waiting_for_answer"
    case finished
}

/// Where a chat is in the lesson it's playing (lesson-progress.json in the chat folder).
struct LessonProgress: Codable, Equatable {
    let formatVersion: Int
    let projectId: String
    let lessonId: String
    let lessonFolderName: String
    let lessonTitle: String
    let unitCount: Int
    let currentUnitIndex: Int
    /// Check units: the question being asked.
    let currentQuestionIndex: Int
    /// Wrong answers to the current question so far.
    let attemptsOnCurrentQuestion: Int
    let state: LessonPlaybackState
    /// How much of the current unit's narration was heard before a pause.
    let heardCharacterCount: Int
    let completedUnitIds: [String]
    let startedAt: String
    let updatedAt: String
}

/// lesson_control's actions.
enum LessonControlAction: String {
    case play
    case pause
    case next
    case previous
    case jump
    case stop
}

/// Who started a turn: the user (a message), or the bridge's lesson player (a unit's narration).
enum CompanionTurnSource: String {
    case user
    case lesson
}

enum ClaudeBridgeEvent {
    case ready
    /// `source` is .lesson for a lesson turn the bridge started itself (its turnId is "lesson-…").
    case turnStarted(sessionID: String, turnID: String, source: CompanionTurnSource)
    case textDelta(sessionID: String, turnID: String, text: String)
    case turnFinished(CompanionTurnFinishedEvent)
    case chatUpdated(CompanionChatSummary)
    /// Claude called take_screenshot; answer with screensCaptured(captureRequestID:…).
    case captureScreensRequested(sessionID: String, captureRequestID: String)
    /// A screenshot was saved, or renamed by background naming.
    case screenshotSaved(sessionID: String, screenshot: StoredScreenshot, folderPath: String)
    case pointAt(CompanionPointAtEvent)
    case chatDeleted(sessionID: String)
    /// The chat's guide changed (Claude's markers, or a guide command).
    case guideUpdated(GuideUpdatedEvent)
    case canvas(CanvasEvent)
    case bridgeError(message: String)
    // Phase 6
    case projectUpdated(ProjectSummary)
    /// A material's indexing moved on (indexing → indexed or failed), or it was re-indexed.
    case materialUpdated(projectID: String, material: StoredMaterial)
    case prepUpdated(PrepJob)
    /// nil: the chat no longer plays a lesson.
    case lessonProgress(sessionID: String, progress: LessonProgress?)
    /// Learning (docs/learning-protocol.md): learner_updated, graph_updated and the tutor's events.
    case learning(LearningBridgeEvent)
}

enum ClaudeBridgeStatus: Equatable {
    case notStarted
    case starting
    case ready
    case failed(reason: String)
}

struct ClaudeBridgeError: LocalizedError {
    let message: String
    /// Learning and tutor commands say what kind of failure it was ("no-student", "graph-not-ready"…).
    var code: LearningErrorCode? = nil
    var errorDescription: String? { message }
}

// MARK: - Client

@MainActor
final class ClaudeBridgeClient: ObservableObject {
    @Published private(set) var bridgeStatus: ClaudeBridgeStatus = .notStarted

    /// Every event the bridge emits, delivered on the main actor.
    let bridgeEventPublisher = PassthroughSubject<ClaudeBridgeEvent, Never>()

    private var bridgeProcess: Process?
    private var bridgeStandardInput: FileHandle?
    /// Replies are matched to their command by requestId.
    private var pendingReplyContinuationsByRequestID: [String: CheckedContinuation<Data, Error>] = [:]
    private var isShuttingDown = false
    private var consecutiveUnexpectedExitCount = 0

    func start() {
        guard bridgeProcess == nil else { return }
        isShuttingDown = false
        // A write to the bridge's stdin in the moment between its exit and our
        // exit handler would raise SIGPIPE and kill the app. Ignored, the
        // write throws instead, and the command fails with an error.
        signal(SIGPIPE, SIG_IGN)

        let localConfiguration = CognifyLocalConfiguration.shared
        guard let nodeExecutablePath = localConfiguration.resolveNodeExecutablePath() else {
            bridgeStatus = .failed(reason: "Node not found. Set nodeExecutablePath in cognify.local.json.")
            return
        }
        let bridgeEntryPointPath = CognifyLocalConfiguration.bridgeEntryPointURL.path
        guard FileManager.default.fileExists(atPath: bridgeEntryPointPath) else {
            bridgeStatus = .failed(reason: "Bridge not built. Run `npm install && npm run build` in bridge/.")
            return
        }

        bridgeStatus = .starting

        let process = Process()
        process.executableURL = URL(fileURLWithPath: nodeExecutablePath)
        process.arguments = [bridgeEntryPointPath]
        process.currentDirectoryURL = CognifyLocalConfiguration.repositoryRootDirectoryURL.appendingPathComponent("bridge")
        process.environment = Self.makeBridgeEnvironment(nodeExecutablePath: nodeExecutablePath)

        let standardInputPipe = Pipe()
        let standardOutputPipe = Pipe()
        let standardErrorPipe = Pipe()
        process.standardInput = standardInputPipe
        process.standardOutput = standardOutputPipe
        process.standardError = standardErrorPipe

        // stdout carries the JSON protocol. readabilityHandler runs on a
        // background queue, so it only splits bytes into lines; parsing and
        // state changes happen on the main actor.
        let standardOutputLineSplitter = NewlineDelimitedLineSplitter()
        standardOutputPipe.fileHandleForReading.readabilityHandler = { [weak self] fileHandle in
            let availableData = fileHandle.availableData
            // Empty means end of file (the bridge exited). A handler left in
            // place at EOF keeps firing, spinning a core until the next restart.
            guard !availableData.isEmpty else {
                fileHandle.readabilityHandler = nil
                return
            }
            let completeLines = standardOutputLineSplitter.appendAndExtractCompleteLines(availableData)
            guard !completeLines.isEmpty else { return }
            Task { @MainActor [weak self] in
                for completeLine in completeLines {
                    self?.handleBridgeOutputLine(completeLine)
                }
            }
        }

        // stderr is the bridge's log; forward it to the Xcode console.
        standardErrorPipe.fileHandleForReading.readabilityHandler = { fileHandle in
            let availableData = fileHandle.availableData
            guard !availableData.isEmpty else {
                fileHandle.readabilityHandler = nil
                return
            }
            guard let logText = String(data: availableData, encoding: .utf8) else { return }
            for logLine in logText.split(separator: "\n") {
                print("🌉 \(logLine)")
            }
        }

        process.terminationHandler = { [weak self] terminatedProcess in
            let exitStatus = terminatedProcess.terminationStatus
            Task { @MainActor [weak self] in
                self?.handleBridgeProcessExit(exitStatus: exitStatus)
            }
        }

        do {
            try process.run()
            bridgeProcess = process
            bridgeStandardInput = standardInputPipe.fileHandleForWriting
            print("🌉 Claude bridge launched (pid \(process.processIdentifier))")
        } catch {
            bridgeStatus = .failed(reason: "Could not launch the bridge: \(error.localizedDescription)")
        }
    }

    /// Closes the bridge's stdin, which makes it back up the active
    /// transcript and exit cleanly. Called when the app quits.
    func stop() {
        isShuttingDown = true
        try? bridgeStandardInput?.close()
        bridgeStandardInput = nil
    }

    // MARK: - Commands

    func listChats() async throws -> [CompanionChatSummary] {
        struct ListChatsReply: Decodable { let chats: [CompanionChatSummary] }
        return try await sendCommand(["type": "list_chats"], replyType: ListChatsReply.self).chats
    }

    /// - Parameter projectID: the project the chat belongs to (its folder goes in the project's chats/), or nil.
    func createChat(projectID: String? = nil) async throws -> CompanionChatSummary {
        struct CreateChatReply: Decodable { let chat: CompanionChatSummary }
        var command: [String: Any] = ["type": "create_chat"]
        if let projectID { command["projectId"] = projectID }
        return try await sendCommand(command, replyType: CreateChatReply.self).chat
    }

    /// Loads a chat's history and pre-warms its Claude Code session.
    func openChat(sessionID: String) async throws -> (chat: CompanionChatSummary, messages: [CompanionChatMessage]) {
        struct OpenChatReply: Decodable {
            let chat: CompanionChatSummary
            let messages: [CompanionChatMessage]
        }
        let openChatReply = try await sendCommand(
            ["type": "open_chat", "sessionId": sessionID],
            replyType: OpenChatReply.self
        )
        return (openChatReply.chat, openChatReply.messages)
    }

    struct SendMessageResult: Decodable {
        let turnId: String
        /// Numbers the bridge gave the attached screenshot-chord (fn+S) captures.
        let attachedScreenshotNumbers: [Int]
    }

    /// Starts a turn. The reply streams as events.
    /// `attachedScreenSets` are screenshot-chord (fn+S) captures queued since the last message.
    func sendMessage(
        sessionID: String,
        messageText: String,
        inputMode: CompanionTurnInputMode,
        attachedScreenSets: [CapturedScreenSet] = [],
        aboutStepID: String? = nil,
        turnID: String? = nil,
        interruptedReplyHeardText: String? = nil,
        canvasState: CanvasSession.MessageState? = nil,
        liveCanvasScreenSet: CapturedScreenSet? = nil
    ) async throws -> SendMessageResult {
        var command: [String: Any] = [
            "type": "send_message",
            "sessionId": sessionID,
            "text": messageText,
            "inputMode": inputMode.rawValue,
            "attachedScreenSets": try Self.jsonObject(attachedScreenSets),
        ]
        // Asked from the Quick Step Guide: the bridge tells Claude which step.
        if let aboutStepID { command["aboutStepId"] = aboutStepID }
        // The app's own name for the turn; every event of it carries this turnId.
        if let turnID { command["turnId"] = turnID }
        // The user cut the last spoken reply off: what they'd heard of it.
        if let interruptedReplyHeardText { command["interruptedReplyHeardText"] = interruptedReplyHeardText }
        // What canvas is open and what of Claude's drawing was really drawn (the bridge follows it).
        if let canvasState { command["canvasState"] = Self.canvasStateObject(canvasState) }
        if let liveCanvasScreenSet { command["liveCanvasScreenSet"] = try Self.jsonObject(liveCanvasScreenSet) }
        return try await sendCommand(command, replyType: SendMessageResult.self)
    }

    func listScreenshots(sessionID: String) async throws -> [StoredScreenshot] {
        struct ListScreenshotsReply: Decodable { let screenshots: [StoredScreenshot] }
        return try await sendCommand(
            ["type": "list_screenshots", "sessionId": sessionID],
            replyType: ListScreenshotsReply.self
        ).screenshots
    }

    /// Answers a captureScreensRequested event with the capture, or why it failed.
    func screensCaptured(captureRequestID: String, screenSet: CapturedScreenSet?, errorMessage: String?) async throws {
        struct EmptyReply: Decodable {}
        var commandFields: [String: Any] = ["type": "screens_captured", "captureRequestId": captureRequestID]
        if let screenSet { commandFields["screenSet"] = try Self.jsonObject(screenSet) }
        if let errorMessage { commandFields["errorMessage"] = errorMessage }
        _ = try await sendCommand(commandFields, replyType: EmptyReply.self)
    }

    @discardableResult
    func markRead(sessionID: String) async throws -> CompanionChatSummary {
        struct ChatReply: Decodable { let chat: CompanionChatSummary }
        return try await sendCommand(["type": "mark_read", "sessionId": sessionID], replyType: ChatReply.self).chat
    }

    /// Renames the chat's folder (the title the user sees).
    func renameChat(sessionID: String, title: String) async throws -> CompanionChatSummary {
        struct ChatReply: Decodable { let chat: CompanionChatSummary }
        return try await sendCommand(
            ["type": "rename_chat", "sessionId": sessionID, "title": title],
            replyType: ChatReply.self
        ).chat
    }

    /// Moves the chat's folder to the Trash; a chatDeleted event follows.
    func deleteChat(sessionID: String) async throws {
        struct EmptyReply: Decodable {}
        _ = try await sendCommand(["type": "delete_chat", "sessionId": sessionID], replyType: EmptyReply.self)
    }

    // MARK: Quick Step Guide (every command answers with the guide as it is now)

    private struct GuideReply: Decodable { let guide: QuickStepGuide? }

    func getGuide(sessionID: String) async throws -> QuickStepGuide? {
        try await sendCommand(["type": "get_guide", "sessionId": sessionID], replyType: GuideReply.self).guide
    }

    @discardableResult
    func setGuideStepDone(sessionID: String, guideID: String?, stepID: String, done: Bool) async throws -> QuickStepGuide? {
        try await sendCommand(
            Self.addingGuideID(guideID, to: ["type": "set_guide_step_done", "sessionId": sessionID, "stepId": stepID, "done": done]),
            replyType: GuideReply.self
        ).guide
    }

    /// The guide the user acted on: the bridge refuses the edit if Claude
    /// replaced the list in the meantime (step IDs restart in a new guide).
    private static func addingGuideID(_ guideID: String?, to command: [String: Any]) -> [String: Any] {
        guard let guideID else { return command }
        var commandWithGuideID = command
        commandWithGuideID["guideId"] = guideID
        return commandWithGuideID
    }

    /// Step pointing's last resort: Haiku looks at the capture for the target.
    /// Returns AppKit global coordinates, or nil when it isn't visible.
    func locateOnScreen(targetLabel: String, stepText: String, displays: [CapturedDisplayImage]) async throws -> CGPoint? {
        struct LocateReply: Decodable {
            struct Found: Decodable { let x: Double; let y: Double }
            let found: Found?
        }
        let reply = try await sendCommand(
            [
                "type": "locate_on_screen",
                "targetLabel": targetLabel,
                "stepText": stepText,
                "displays": try Self.jsonObject(displays),
            ],
            replyType: LocateReply.self
        )
        return reply.found.map { CGPoint(x: $0.x, y: $0.y) }
    }

    // The user's own edits. Each replies with the guide as it is now.

    @discardableResult
    func editGuideStep(sessionID: String, guideID: String?, stepID: String, text: String) async throws -> QuickStepGuide? {
        try await sendCommand(
            Self.addingGuideID(guideID, to: ["type": "edit_guide_step", "sessionId": sessionID, "stepId": stepID, "text": text]),
            replyType: GuideReply.self
        ).guide
    }

    /// Adds a step after `afterStepID`, or at the end when it's nil.
    @discardableResult
    func addGuideStep(sessionID: String, guideID: String?, afterStepID: String?, text: String) async throws -> QuickStepGuide? {
        try await sendCommand(
            Self.addingGuideID(guideID, to: ["type": "add_guide_step", "sessionId": sessionID, "afterStepId": afterStepID ?? NSNull(), "text": text]),
            replyType: GuideReply.self
        ).guide
    }

    @discardableResult
    func removeGuideStep(sessionID: String, guideID: String?, stepID: String) async throws -> QuickStepGuide? {
        try await sendCommand(
            Self.addingGuideID(guideID, to: ["type": "remove_guide_step", "sessionId": sessionID, "stepId": stepID]),
            replyType: GuideReply.self
        ).guide
    }

    /// The new order: every step's ID exactly once.
    @discardableResult
    func reorderGuideSteps(sessionID: String, guideID: String?, stepIDs: [String]) async throws -> QuickStepGuide? {
        try await sendCommand(
            Self.addingGuideID(guideID, to: ["type": "reorder_guide_steps", "sessionId": sessionID, "stepIds": stepIDs]),
            replyType: GuideReply.self
        ).guide
    }

    /// Brings back the most recently replaced guide (the current one is retired as closed).
    @discardableResult
    func restorePreviousGuide(sessionID: String) async throws -> QuickStepGuide? {
        try await sendCommand(["type": "restore_previous_guide", "sessionId": sessionID], replyType: GuideReply.self).guide
    }

    /// Retires the chat's guide (kept in guide.json, restorable). Reason: "chat_switched" or "closed".
    @discardableResult
    func retireGuide(sessionID: String, reason: String) async throws -> QuickStepGuide? {
        try await sendCommand(
            ["type": "retire_guide", "sessionId": sessionID, "reason": reason],
            replyType: GuideReply.self
        ).guide
    }

    func setPreferences(screenshotNamingEnabled: Bool, obsidianVaultPath: String?) async throws {
        struct EmptyReply: Decodable {}
        _ = try await sendCommand(
            ["type": "set_preferences", "screenshotNamingEnabled": screenshotNamingEnabled, "obsidianVaultPath": obsidianVaultPath ?? NSNull()],
            replyType: EmptyReply.self
        )
    }

    // MARK: Canvases

    func listCanvases(sessionID: String) async throws -> [CanvasSummary] {
        struct ListReply: Decodable { let canvases: [CanvasSummary] }
        return try await sendCommand(["type": "list_canvases", "sessionId": sessionID], replyType: ListReply.self).canvases
    }

    /// The saved scene and Claude's elements laid out, both as raw JSON for the page.
    func getCanvas(sessionID: String, canvasNumber: Int) async throws -> (canvas: CanvasSummary, sceneJSON: String?, skeletonsJSON: String, userChangesThrough: Int) {
        let replyObject = try await sendCommandForJSONObject(["type": "get_canvas", "sessionId": sessionID, "canvasNumber": canvasNumber])
        guard let canvasObject = replyObject["canvas"],
              let canvasData = try? JSONSerialization.data(withJSONObject: canvasObject) else {
            throw ClaudeBridgeError(message: "The bridge sent no canvas")
        }
        let canvas = try JSONDecoder().decode(CanvasSummary.self, from: canvasData)
        let sceneJSON = (replyObject["scene"] as? [String: Any]).flatMap(CanvasJSON.string(from:))
        let skeletonsJSON = (replyObject["skeletons"] as? [Any]).flatMap(CanvasJSON.string(from:)) ?? "[]"
        return (canvas, sceneJSON, skeletonsJSON, Self.integer(replyObject["userChangesThrough"]))
    }

    func newCanvas(sessionID: String, title: String) async throws -> CanvasSummary {
        struct CanvasReply: Decodable { let canvas: CanvasSummary }
        return try await sendCommand(["type": "new_canvas", "sessionId": sessionID, "title": title], replyType: CanvasReply.self).canvas
    }

    func setActiveCanvas(sessionID: String, canvasNumber: Int?) async throws {
        struct EmptyReply: Decodable {}
        _ = try await sendCommand(["type": "set_active_canvas", "sessionId": sessionID, "canvasNumber": canvasNumber ?? NSNull()], replyType: EmptyReply.self)
    }

    /// - Parameter userChangeSequence: the app's number for the report's user changes (CanvasSession), when it has any.
    func saveCanvas(sessionID: String, canvasNumber: Int, report: CanvasSceneReport, userChangeSequence: Int?) async throws {
        struct EmptyReply: Decodable {}
        var command: [String: Any] = [
            "type": "save_canvas",
            "sessionId": sessionID,
            "canvasNumber": canvasNumber,
            "scene": ["elements": report.elements, "files": report.files],
            "changedByUser": report.changedByUser,
        ]
        if let snapshotPNGBase64 = report.snapshotPNGBase64 { command["snapshotPngBase64"] = snapshotPNGBase64 }
        if !report.userChanges.isEmpty { command["userChanges"] = report.userChanges }
        if let userChangeSequence { command["userChangeSequence"] = userChangeSequence }
        _ = try await sendCommand(command, replyType: EmptyReply.self)
    }

    /// Writes the canvas into the Obsidian vault; returns the file's path.
    func exportCanvasToObsidian(sessionID: String, canvasNumber: Int) async throws -> String {
        struct ExportReply: Decodable { let filePath: String }
        return try await sendCommand(["type": "export_canvas_to_obsidian", "sessionId": sessionID, "canvasNumber": canvasNumber], replyType: ExportReply.self).filePath
    }

    // MARK: Projects and materials (Phase 6)

    private struct ProjectReply: Decodable { let project: ProjectSummary }
    private struct MaterialsReply: Decodable { let materials: [StoredMaterial] }
    private struct PrepJobReply: Decodable { let job: PrepJob }
    private struct LessonProgressReply: Decodable { let progress: LessonProgress? }
    private struct EmptyCommandReply: Decodable {}

    func listProjects() async throws -> [ProjectSummary] {
        struct ListProjectsReply: Decodable { let projects: [ProjectSummary] }
        return try await sendCommand(["type": "list_projects"], replyType: ListProjectsReply.self).projects
    }

    /// A name that's taken gets " 2" (the bridge decides; the reply has the name it used).
    func createProject(name: String) async throws -> ProjectSummary {
        try await sendCommand(["type": "create_project", "name": name], replyType: ProjectReply.self).project
    }

    /// Changes only what's given.
    /// - Parameter defaultModel: nil leaves the model as it is; `.some(nil)` sets it back to the app's model.
    func updateProject(projectID: String, name: String? = nil, instructions: String? = nil, defaultModel: String?? = nil) async throws -> ProjectSummary {
        var command: [String: Any] = ["type": "update_project", "projectId": projectID]
        if let name { command["name"] = name }
        if let instructions { command["instructions"] = instructions }
        if let defaultModel { command["defaultModel"] = defaultModel.map { $0 as Any } ?? NSNull() }
        return try await sendCommand(command, replyType: ProjectReply.self).project
    }

    func listMaterials(projectID: String) async throws -> [StoredMaterial] {
        try await sendCommand(["type": "list_materials", "projectId": projectID], replyType: MaterialsReply.self).materials
    }

    /// The bridge copies the files into the project and indexes them in the
    /// background: they come back as "indexing", and materialUpdated events follow.
    func addMaterials(projectID: String, filePaths: [String]) async throws -> [StoredMaterial] {
        try await sendCommand(["type": "add_materials", "projectId": projectID, "filePaths": filePaths], replyType: MaterialsReply.self).materials
    }

    func removeMaterial(projectID: String, materialID: String) async throws {
        _ = try await sendCommand(["type": "remove_material", "projectId": projectID, "materialId": materialID], replyType: EmptyCommandReply.self)
    }

    /// Indexes a folder in place (an Obsidian vault folder); it's re-indexed when its files change.
    func linkFolder(projectID: String, folderPath: String) async throws -> [StoredMaterial] {
        try await sendCommand(["type": "link_folder", "projectId": projectID, "folderPath": folderPath], replyType: MaterialsReply.self).materials
    }

    /// One page's extracted text (nil when the material has no such page).
    func getMaterialPage(projectID: String, materialID: String, pageNumber: Int) async throws -> (material: StoredMaterial, page: MaterialPage?) {
        struct MaterialPageReply: Decodable {
            let material: StoredMaterial
            let page: MaterialPage?
        }
        let reply = try await sendCommand(
            ["type": "get_material_page", "projectId": projectID, "materialId": materialID, "pageNumber": pageNumber],
            replyType: MaterialPageReply.self
        )
        return (reply.material, reply.page)
    }

    /// Moves the chat's folder into a project's chats/, or back out (nil). The bridge closes its session first.
    func moveChat(sessionID: String, projectID: String?) async throws -> CompanionChatSummary {
        struct ChatReply: Decodable { let chat: CompanionChatSummary }
        return try await sendCommand(
            ["type": "move_chat", "sessionId": sessionID, "projectId": projectID ?? NSNull()],
            replyType: ChatReply.self
        ).chat
    }

    // MARK: Prep and lessons (Phase 6)

    func listLessons(projectID: String) async throws -> [LessonSummary] {
        struct ListLessonsReply: Decodable { let lessons: [LessonSummary] }
        return try await sendCommand(["type": "list_lessons", "projectId": projectID], replyType: ListLessonsReply.self).lessons
    }

    /// The lesson (once prepared), its plan (once planned) and its prep job (while it has one).
    func getLesson(projectID: String, lessonID: String) async throws -> (lesson: Lesson?, plan: LessonPlan?, job: PrepJob?) {
        struct GetLessonReply: Decodable {
            let lesson: Lesson?
            let plan: LessonPlan?
            let job: PrepJob?
        }
        let reply = try await sendCommand(["type": "get_lesson", "projectId": projectID, "lessonId": lessonID], replyType: GetLessonReply.self)
        return (reply.lesson, reply.plan, reply.job)
    }

    /// Queues a lesson to prepare in the background (prepUpdated events follow).
    /// - Parameters:
    ///   - focus: a narrower sub-topic or sub-task ("only slow start"), or nil.
    ///   - materialIDs: the materials to draw on; nil for all of the project's.
    ///   - verifyPlan: stop at the plan for the user to check and approve.
    func startPrep(
        projectID: String,
        taskType: PrepTaskType,
        request: String,
        focus: String?,
        materialIDs: [String]?,
        verifyPlan: Bool
    ) async throws -> PrepJob {
        try await sendCommand(
            [
                "type": "start_prep",
                "projectId": projectID,
                "taskType": taskType.rawValue,
                "request": request,
                "focus": focus ?? NSNull(),
                "materialIds": materialIDs ?? NSNull(),
                "verifyPlan": verifyPlan,
            ],
            replyType: PrepJobReply.self
        ).job
    }

    /// The user's edited plan; preparation continues from it.
    func approvePrepPlan(jobID: String, plan: LessonPlan) async throws -> PrepJob {
        try await sendCommand(
            ["type": "approve_prep_plan", "jobId": jobID, "plan": try Self.jsonObject(plan)],
            replyType: PrepJobReply.self
        ).job
    }

    func cancelPrep(jobID: String) async throws -> PrepJob {
        try await sendCommand(["type": "cancel_prep", "jobId": jobID], replyType: PrepJobReply.self).job
    }

    /// Every prep job, queued and running first.
    func listPrepJobs() async throws -> [PrepJob] {
        struct ListPrepJobsReply: Decodable { let jobs: [PrepJob] }
        return try await sendCommand(["type": "list_prep_jobs"], replyType: ListPrepJobsReply.self).jobs
    }

    /// Plays a prepared lesson in this chat (which must be in the lesson's project).
    func startLesson(sessionID: String, projectID: String, lessonID: String) async throws -> LessonProgress {
        struct StartLessonReply: Decodable { let progress: LessonProgress }
        return try await sendCommand(
            ["type": "start_lesson", "sessionId": sessionID, "projectId": projectID, "lessonId": lessonID],
            replyType: StartLessonReply.self
        ).progress
    }

    /// - Parameter unitIndex: the unit to go to, for `.jump`.
    func lessonControl(sessionID: String, action: LessonControlAction, unitIndex: Int? = nil) async throws -> LessonProgress? {
        var command: [String: Any] = ["type": "lesson_control", "sessionId": sessionID, "action": action.rawValue]
        if let unitIndex { command["unitIndex"] = unitIndex }
        return try await sendCommand(command, replyType: LessonProgressReply.self).progress
    }

    /// A lesson turn's audio finished playing (or it was shown, when not spoken).
    func lessonTurnPresented(sessionID: String, turnID: String) async throws {
        _ = try await sendCommand(["type": "lesson_turn_presented", "sessionId": sessionID, "turnId": turnID], replyType: EmptyCommandReply.self)
    }

    func getLessonProgress(sessionID: String) async throws -> LessonProgress? {
        try await sendCommand(["type": "get_lesson_progress", "sessionId": sessionID], replyType: LessonProgressReply.self).progress
    }

    /// send_message's canvasState (also sent with the tutor's turn commands).
    private static func canvasStateObject(_ canvasState: CanvasSession.MessageState) -> [String: Any] {
        [
            "openCanvasNumber": canvasState.openCanvasNumber.map { $0 as Any } ?? NSNull(),
            "appliedClaudeElementIds": canvasState.appliedClaudeElementIDs,
            "shownCanvasNumbers": canvasState.shownCanvasNumbers,
        ]
    }

    /// Encodable value → the plain JSON object JSONSerialization accepts.
    private static func jsonObject<Value: Encodable>(_ value: Value) throws -> Any {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(value))
    }

    func cancelTurn(sessionID: String) async throws {
        struct EmptyReply: Decodable {}
        _ = try await sendCommand(["type": "cancel_turn", "sessionId": sessionID], replyType: EmptyReply.self)
    }

    func setModel(modelAlias: String) async throws {
        struct SetModelReply: Decodable { let model: String }
        _ = try await sendCommand(["type": "set_model", "model": modelAlias], replyType: SetModelReply.self)
    }

    /// How a chat's Claude signs in: "subscription" (the terminal login) or "api_key" (.env's key).
    func chatSignIn(sessionID: String) async throws -> String {
        struct ChatSignInReply: Decodable { let mode: String }
        return try await sendCommand(["type": "get_chat_sign_in", "sessionId": sessionID], replyType: ChatSignInReply.self).mode
    }

    /// Switches it; the chat's session starts again with it, resuming the conversation.
    func setChatSignIn(sessionID: String, mode: String) async throws -> String {
        struct ChatSignInReply: Decodable { let mode: String }
        return try await sendCommand(["type": "set_chat_sign_in", "sessionId": sessionID, "mode": mode], replyType: ChatSignInReply.self).mode
    }

    /// For replies whose parts stay raw JSON (canvas scenes): the reply's data as an object.
    private func sendCommandForJSONObject(_ commandFields: [String: Any]) async throws -> [String: Any] {
        let replyData = try await sendCommandForData(commandFields)
        return (try? JSONSerialization.jsonObject(with: replyData) as? [String: Any]) ?? [:]
    }

    private func sendCommand<ReplyData: Decodable>(
        _ commandFields: [String: Any],
        replyType: ReplyData.Type
    ) async throws -> ReplyData {
        try JSONDecoder().decode(ReplyData.self, from: try await sendCommandForData(commandFields))
    }

    private func sendCommandForData(_ commandFields: [String: Any]) async throws -> Data {
        guard let bridgeStandardInput, bridgeStatus == .ready else {
            throw ClaudeBridgeError(message: "Claude bridge is not running")
        }

        let requestID = UUID().uuidString
        var commandWithRequestID = commandFields
        commandWithRequestID["requestId"] = requestID
        var commandLineData = try JSONSerialization.data(withJSONObject: commandWithRequestID)
        commandLineData.append(0x0A) // newline terminates the command

        let replyData: Data = try await withCheckedThrowingContinuation { continuation in
            pendingReplyContinuationsByRequestID[requestID] = continuation
            do {
                try bridgeStandardInput.write(contentsOf: commandLineData)
            } catch {
                pendingReplyContinuationsByRequestID.removeValue(forKey: requestID)
                continuation.resume(throwing: error)
            }
        }
        return replyData
    }

    // MARK: - Incoming Lines

    private func handleBridgeOutputLine(_ lineData: Data) {
        guard let lineObject = try? JSONSerialization.jsonObject(with: lineData) as? [String: Any],
              let lineType = lineObject["type"] as? String else {
            print("⚠️ Claude bridge: unparseable output line")
            return
        }

        if lineType == "reply" {
            handleReply(lineObject)
        } else if lineType == "event" {
            handleEvent(lineObject, lineData: lineData)
        }
    }

    private func handleReply(_ replyObject: [String: Any]) {
        guard let requestID = replyObject["requestId"] as? String,
              let continuation = pendingReplyContinuationsByRequestID.removeValue(forKey: requestID) else {
            return
        }

        if replyObject["ok"] as? Bool == true {
            let replyDataObject = replyObject["data"] ?? [String: Any]()
            let replyData = (try? JSONSerialization.data(withJSONObject: replyDataObject)) ?? Data("{}".utf8)
            continuation.resume(returning: replyData)
        } else {
            let errorMessage = replyObject["error"] as? String ?? "Unknown bridge error"
            let errorCode = (replyObject["errorCode"] as? String).map { LearningErrorCode(rawValue: $0) ?? .unrecognized }
            continuation.resume(throwing: ClaudeBridgeError(message: errorMessage, code: errorCode))
        }
    }

    private func handleEvent(_ eventObject: [String: Any], lineData: Data) {
        guard let eventName = eventObject["event"] as? String else { return }

        switch eventName {
        case "ready":
            bridgeStatus = .ready
            consecutiveUnexpectedExitCount = 0
            bridgeEventPublisher.send(.ready)

        case "turn_started":
            guard let sessionID = eventObject["sessionId"] as? String,
                  let turnID = eventObject["turnId"] as? String else { return }
            // A bridge from before Phase 6 sends no source: its turns are all the user's.
            let turnSource = (eventObject["source"] as? String).flatMap(CompanionTurnSource.init(rawValue:)) ?? .user
            bridgeEventPublisher.send(.turnStarted(sessionID: sessionID, turnID: turnID, source: turnSource))

        case "text_delta":
            guard let sessionID = eventObject["sessionId"] as? String,
                  let turnID = eventObject["turnId"] as? String,
                  let text = eventObject["text"] as? String else { return }
            bridgeEventPublisher.send(.textDelta(sessionID: sessionID, turnID: turnID, text: text))

        case "turn_finished":
            do {
                let turnFinishedEvent = try JSONDecoder().decode(CompanionTurnFinishedEvent.self, from: lineData)
                bridgeEventPublisher.send(.turnFinished(turnFinishedEvent))
            } catch {
                print("⚠️ Claude bridge: could not decode turn_finished: \(error)")
            }

        case "chat_updated":
            struct ChatUpdatedEvent: Decodable { let chat: CompanionChatSummary }
            if let chatUpdatedEvent = try? JSONDecoder().decode(ChatUpdatedEvent.self, from: lineData) {
                bridgeEventPublisher.send(.chatUpdated(chatUpdatedEvent.chat))
            }

        case "capture_screens_requested":
            guard let sessionID = eventObject["sessionId"] as? String,
                  let captureRequestID = eventObject["captureRequestId"] as? String else { return }
            bridgeEventPublisher.send(.captureScreensRequested(sessionID: sessionID, captureRequestID: captureRequestID))

        case "screenshot_saved":
            struct ScreenshotSavedEvent: Decodable {
                let sessionId: String
                let screenshot: StoredScreenshot
                let folderPath: String
            }
            if let screenshotSavedEvent = try? JSONDecoder().decode(ScreenshotSavedEvent.self, from: lineData) {
                bridgeEventPublisher.send(.screenshotSaved(
                    sessionID: screenshotSavedEvent.sessionId,
                    screenshot: screenshotSavedEvent.screenshot,
                    folderPath: screenshotSavedEvent.folderPath
                ))
            }

        case "point_at":
            if let pointAtEvent = try? JSONDecoder().decode(CompanionPointAtEvent.self, from: lineData) {
                bridgeEventPublisher.send(.pointAt(pointAtEvent))
            }

        case "chat_deleted":
            guard let sessionID = eventObject["sessionId"] as? String else { return }
            bridgeEventPublisher.send(.chatDeleted(sessionID: sessionID))

        case "guide_updated":
            do {
                bridgeEventPublisher.send(.guideUpdated(try JSONDecoder().decode(GuideUpdatedEvent.self, from: lineData)))
            } catch {
                print("⚠️ Claude bridge: could not decode guide_updated: \(error)")
            }

        case "canvas_opened", "canvas_changed", "canvas_closed":
            if let canvasEvent = Self.decodeCanvasEvent(eventName: eventName, eventObject: eventObject) {
                bridgeEventPublisher.send(.canvas(canvasEvent))
            }

        case "project_updated":
            struct ProjectUpdatedEvent: Decodable { let project: ProjectSummary }
            do {
                bridgeEventPublisher.send(.projectUpdated(try JSONDecoder().decode(ProjectUpdatedEvent.self, from: lineData).project))
            } catch {
                print("⚠️ Claude bridge: could not decode project_updated: \(error)")
            }

        case "material_updated":
            struct MaterialUpdatedEvent: Decodable {
                let projectId: String
                let material: StoredMaterial
            }
            do {
                let materialUpdatedEvent = try JSONDecoder().decode(MaterialUpdatedEvent.self, from: lineData)
                bridgeEventPublisher.send(.materialUpdated(projectID: materialUpdatedEvent.projectId, material: materialUpdatedEvent.material))
            } catch {
                print("⚠️ Claude bridge: could not decode material_updated: \(error)")
            }

        case "prep_updated":
            struct PrepUpdatedEvent: Decodable { let job: PrepJob }
            do {
                bridgeEventPublisher.send(.prepUpdated(try JSONDecoder().decode(PrepUpdatedEvent.self, from: lineData).job))
            } catch {
                print("⚠️ Claude bridge: could not decode prep_updated: \(error)")
            }

        case "lesson_progress":
            struct LessonProgressEvent: Decodable {
                let sessionId: String
                let progress: LessonProgress?
            }
            do {
                let lessonProgressEvent = try JSONDecoder().decode(LessonProgressEvent.self, from: lineData)
                bridgeEventPublisher.send(.lessonProgress(sessionID: lessonProgressEvent.sessionId, progress: lessonProgressEvent.progress))
            } catch {
                print("⚠️ Claude bridge: could not decode lesson_progress: \(error)")
            }

        case "bridge_error":
            let message = eventObject["message"] as? String ?? "Unknown bridge error"
            print("⚠️ Claude bridge error: \(message)")
            bridgeEventPublisher.send(.bridgeError(message: message))

        default:
            guard LearningBridgeEvent.eventNames.contains(eventName) else { break }
            do {
                if let learningEvent = try LearningBridgeEvent.decode(eventName: eventName, from: lineData) {
                    bridgeEventPublisher.send(.learning(learningEvent))
                }
            } catch {
                print("⚠️ Claude bridge: could not decode \(eventName): \(error)")
            }
        }
    }

    /// A JSON number as an Int (large ones, like the user-change numbers, arrive as Int64 or Double).
    static func integer(_ value: Any?) -> Int {
        if let number = value as? NSNumber { return number.intValue }
        return 0
    }

    private static func decodeCanvasEvent(eventName: String, eventObject: [String: Any]) -> CanvasEvent? {
        guard let sessionID = eventObject["sessionId"] as? String else { return nil }
        let turnID = eventObject["turnId"] as? String
        let skeletonsJSON = (eventObject["skeletons"] as? [Any]).flatMap(CanvasJSON.string(from:)) ?? "[]"
        switch eventName {
        case "canvas_opened":
            guard let canvasObject = eventObject["canvas"],
                  let canvasData = try? JSONSerialization.data(withJSONObject: canvasObject),
                  let canvas = try? JSONDecoder().decode(CanvasSummary.self, from: canvasData) else { return nil }
            let sceneJSON = (eventObject["scene"] as? [String: Any]).flatMap(CanvasJSON.string(from:))
            return CanvasEvent(sessionID: sessionID, turnID: turnID, change: .opened(canvas, sceneJSON: sceneJSON, skeletonsJSON: skeletonsJSON, userChangesThrough: integer(eventObject["userChangesThrough"])))
        case "canvas_changed":
            guard let canvasNumber = eventObject["canvasNumber"] as? Int else { return nil }
            return CanvasEvent(sessionID: sessionID, turnID: turnID, change: .changed(
                canvasNumber: canvasNumber,
                skeletonsJSON: skeletonsJSON,
                revealIDs: eventObject["revealIds"] as? [String] ?? [],
                userChangesThrough: integer(eventObject["userChangesThrough"])
            ))
        case "canvas_closed":
            guard let canvasNumber = eventObject["canvasNumber"] as? Int else { return nil }
            return CanvasEvent(sessionID: sessionID, turnID: turnID, change: .closed(canvasNumber: canvasNumber))
        default:
            return nil
        }
    }

    // MARK: - Process Lifecycle

    private func handleBridgeProcessExit(exitStatus: Int32) {
        bridgeProcess = nil
        bridgeStandardInput = nil

        let failedRequests = pendingReplyContinuationsByRequestID
        pendingReplyContinuationsByRequestID.removeAll()
        for (_, continuation) in failedRequests {
            continuation.resume(throwing: ClaudeBridgeError(message: "Claude bridge exited"))
        }

        guard !isShuttingDown else {
            bridgeStatus = .notStarted
            return
        }

        // An unexpected exit: restart a couple of times, then give up so a
        // persistent problem (bad config, broken build) doesn't loop forever.
        consecutiveUnexpectedExitCount += 1
        print("⚠️ Claude bridge exited unexpectedly (status \(exitStatus))")
        if consecutiveUnexpectedExitCount <= 3 {
            bridgeStatus = .starting
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                self.start()
            }
        } else {
            bridgeStatus = .failed(reason: "Claude bridge keeps exiting (status \(exitStatus)). Check the Xcode console.")
        }
    }

    /// The bridge inherits our environment minus any Anthropic API
    /// credentials, so a key exported somewhere else can never sneak in. The
    /// bridge itself signs Claude Code in from the repo-root `.env`
    /// (bridge/src/claudeAuthentication.ts): an API key by default, or the
    /// subscription login with COGNIFY_CLAUDE_AUTH=subscription.
    private static func makeBridgeEnvironment(nodeExecutablePath: String) -> [String: String] {
        var bridgeEnvironment = ProcessInfo.processInfo.environment
        bridgeEnvironment.removeValue(forKey: "ANTHROPIC_API_KEY")
        bridgeEnvironment.removeValue(forKey: "ANTHROPIC_AUTH_TOKEN")

        // GUI apps get a minimal PATH; make sure Node's own directory is on it.
        let nodeDirectoryPath = URL(fileURLWithPath: nodeExecutablePath).deletingLastPathComponent().path
        let existingPath = bridgeEnvironment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
        bridgeEnvironment["PATH"] = "\(nodeDirectoryPath):\(existingPath)"
        return bridgeEnvironment
    }
}

// MARK: - Learning commands (docs/learning-protocol.md; types in LearningProtocol.swift)

/// start_tutor_session's reply: the chat the session runs in, and the session.
struct StartTutorSessionReply: Decodable, Equatable {
    let chat: CompanionChatSummary
    let tutor: TutorStateView
    let resumed: Bool
}

extension ClaudeBridgeClient: LearningBridgeCommanding {
    /// A JSON value for an optional field: the value, or null.
    private static func jsonValue(_ value: Any?) -> Any { value ?? NSNull() }

    func getLearningGraph(knownContentHash: String?) async throws -> GraphGetReply {
        try await sendCommand(["type": "graph_get", "knownContentHash": Self.jsonValue(knownContentHash)], replyType: GraphGetReply.self)
    }

    func getLearnerState() async throws -> LearnerState {
        try await sendCommand(["type": "learner_get"], replyType: LearnerState.self)
    }

    func listLearningRoutes() async throws -> LearningRoutes {
        try await sendCommand(["type": "routes_list"], replyType: LearningRoutes.self)
    }

    /// `answers`: set-up answers that pick no route (questionId → answer), merged into the student's; none are sent when empty.
    func enrolLearner(track: LearningTrack, routeID: String, answers: [String: String]) async throws -> LearnerEnrolReply {
        var command: [String: Any] = ["type": "learner_enrol", "track": track.rawValue, "routeId": routeID]
        if !answers.isEmpty { command["answers"] = answers }
        return try await sendCommand(command, replyType: LearnerEnrolReply.self)
    }

    func changeLearnerRoute(track: LearningTrack, routeID: String, answers: [String: String]) async throws -> LearnerEnrolReply {
        var command: [String: Any] = ["type": "learner_change_route", "track": track.rawValue, "routeId": routeID]
        if !answers.isEmpty { command["answers"] = answers }
        return try await sendCommand(command, replyType: LearnerEnrolReply.self)
    }

    /// `englishStage` nil: a new language starts at the track's starting stage, the same language keeps its stage.
    func setLearnerLanguage(_ explanationLanguage: ExplanationLanguage, englishStage: Int?) async throws -> LearnerSetLanguageReply {
        try await sendCommand(
            LearnerLanguageCommandFields.fields(explanationLanguage: explanationLanguage, englishStage: englishStage),
            replyType: LearnerSetLanguageReply.self
        )
    }

    /// learner_set_language without a language: "Move toward English" (nil leaves it), and/or "Not now" to the
    /// stage the last session offered (the bridge saves `stageOfferDeclinedAt`). The language and stage stay.
    func updateLearnerLanguagePreferences(moveTowardEnglish: Bool?, declinesStageSuggestion: Bool) async throws -> LearnerSetLanguageReply {
        try await sendCommand(
            LearnerLanguageCommandFields.fields(moveTowardEnglish: moveTowardEnglish, declinesStageSuggestion: declinesStageSuggestion),
            replyType: LearnerSetLanguageReply.self
        )
    }

    func startPlacement(abandoningCurrent: Bool) async throws -> PlacementState {
        try await sendCommand(["type": "placement_start", "abandonCurrent": abandoningCurrent], replyType: PlacementStateReply.self).placement
    }

    func resumePlacement() async throws -> PlacementState {
        try await sendCommand(["type": "placement_resume"], replyType: PlacementStateReply.self).placement
    }

    func answerPlacement(placementID: String, itemID: String, answer: LearnerAnswer, timeTakenMilliseconds: Int?) async throws -> PlacementAnswerReply {
        try await sendCommand([
            "type": "placement_answer",
            "placementId": placementID,
            "itemId": itemID,
            "answer": try Self.jsonObject(answer),
            "timeTakenMs": Self.jsonValue(timeTakenMilliseconds),
        ], replyType: PlacementAnswerReply.self)
    }

    func pausePlacement(placementID: String) async throws -> PlacementState {
        try await sendCommand(["type": "placement_pause", "placementId": placementID], replyType: PlacementStateReply.self).placement
    }

    func abandonPlacement(placementID: String) async throws -> PlacementState {
        try await sendCommand(["type": "placement_abandon", "placementId": placementID], replyType: PlacementStateReply.self).placement
    }

    func getPlacementResult(placementID: String?) async throws -> PlacementResultView {
        try await sendCommand(["type": "placement_result", "placementId": Self.jsonValue(placementID)], replyType: PlacementResultReply.self).result
    }

    func nextPractice(skillID: String?) async throws -> PracticeNextReply {
        try await sendCommand(["type": "practice_next", "skillId": Self.jsonValue(skillID)], replyType: PracticeNextReply.self)
    }

    func submitPractice(attemptID: String, answer: LearnerAnswer, timeTakenMilliseconds: Int?) async throws -> AttemptSubmitReply {
        try await sendCommand([
            "type": "practice_submit",
            "attemptId": attemptID,
            "answer": try Self.jsonObject(answer),
            "timeTakenMs": Self.jsonValue(timeTakenMilliseconds),
        ], replyType: AttemptSubmitReply.self)
    }

    func practiceHint(attemptID: String) async throws -> AttemptHintReply {
        try await sendCommand(["type": "practice_hint", "attemptId": attemptID], replyType: AttemptHintReply.self)
    }

    func nextReview() async throws -> ReviewNextReply {
        try await sendCommand(["type": "review_next"], replyType: ReviewNextReply.self)
    }

    func submitReview(attemptID: String, answer: LearnerAnswer, timeTakenMilliseconds: Int?) async throws -> ReviewSubmitReply {
        try await sendCommand([
            "type": "review_submit",
            "attemptId": attemptID,
            "answer": try Self.jsonObject(answer),
            "timeTakenMs": Self.jsonValue(timeTakenMilliseconds),
        ], replyType: ReviewSubmitReply.self)
    }

    func reviewHint(attemptID: String) async throws -> AttemptHintReply {
        try await sendCommand(["type": "review_hint", "attemptId": attemptID], replyType: AttemptHintReply.self)
    }

    /// `sessionMinutes`: plan the hero's session at the length the student uses (nil: the tutor's default).
    func getToday(sessionMinutes: Int?) async throws -> TodaySummary {
        try await sendCommand(["type": "today_get", "sessionMinutes": Self.jsonValue(sessionMinutes)], replyType: TodayGetReply.self).today
    }

    func getSkillForecast(skillID: String) async throws -> SkillForecast? {
        try await sendCommand(["type": "skill_forecast_get", "skillId": skillID], replyType: SkillForecastGetReply.self).forecast
    }

    /// `date` is YYYY-MM-DD; nil clears it.
    func setExamDate(_ date: String?, label: String?) async throws -> ExamCountdown? {
        try await sendCommand(["type": "set_exam_date", "date": Self.jsonValue(date), "label": Self.jsonValue(label)], replyType: SetExamDateReply.self).exam
    }

    func exportLearnerData(folderPath: String) async throws -> LearnerExportReply {
        try await sendCommand(["type": "learner_export", "folderPath": folderPath], replyType: LearnerExportReply.self)
    }

    func eraseLearnerData() async throws -> LearnerEraseReply {
        try await sendCommand(["type": "learner_erase", "confirm": true], replyType: LearnerEraseReply.self)
    }

    /// `language` nil: the student's saved language. `focusSkillID`: start on that skill.
    func startTutorSession(projectID: String?, sessionMinutes: Int?, language: ExplanationLanguage?, focusSkillID: String?) async throws -> StartTutorSessionReply {
        try await sendCommand([
            "type": "start_tutor_session",
            "projectId": Self.jsonValue(projectID),
            "sessionMinutes": Self.jsonValue(sessionMinutes),
            "language": Self.jsonValue(language?.rawValue),
            "focusSkillId": Self.jsonValue(focusSkillID),
        ], replyType: StartTutorSessionReply.self)
    }

    /// A tutor turn (CompanionCoordinator sends it like a message, with the same turn fields).
    func runTutorTurn(
        _ action: TutorTurnAction,
        sessionID: String,
        turnID: String,
        inputMode: CompanionTurnInputMode,
        canvasState: CanvasSession.MessageState?,
        interruptedReplyHeardText: String?
    ) async throws -> TutorActionReply {
        var command: [String: Any] = [
            "type": action.commandType,
            "sessionId": sessionID,
            "turnId": turnID,
            "inputMode": inputMode.rawValue,
            "displayText": action.displayText,
        ]
        switch action {
        case .submitAnswer(let itemID, let answer, let timeTakenMilliseconds):
            command["itemId"] = itemID
            command["answer"] = try Self.jsonObject(answer)
            command["timeTakenMs"] = Self.jsonValue(timeTakenMilliseconds)
        case .dontKnow(let itemID):
            command["itemId"] = itemID
        case .help(let kind):
            command["kind"] = kind.rawValue
        case .continueSession, .startSession:
            break
        }
        if let canvasState { command["canvasState"] = Self.canvasStateObject(canvasState) }
        if let interruptedReplyHeardText { command["interruptedReplyHeardText"] = interruptedReplyHeardText }
        return try await sendCommand(command, replyType: TutorActionReply.self)
    }

    func endTutorSession(sessionID: String) async throws -> EndTutorSessionReply {
        try await sendCommand(["type": "end_tutor_session", "sessionId": sessionID], replyType: EndTutorSessionReply.self)
    }

    func getTutorState(sessionID: String) async throws -> TutorStateView? {
        try await sendCommand(["type": "tutor_get", "sessionId": sessionID], replyType: TutorGetReply.self).tutor
    }
}

enum CompanionTurnInputMode: String {
    case voice
    case typed
}

/// Accumulates raw pipe bytes and returns only complete newline-terminated
/// lines. Pipe reads can split a JSON line across chunks, so partial data is
/// held until its newline arrives. Only touched from the pipe's serial
/// readability handler, which is why a lock-free buffer is safe here.
nonisolated private final class NewlineDelimitedLineSplitter: @unchecked Sendable {
    private var pendingBytes = Data()

    func appendAndExtractCompleteLines(_ newBytes: Data) -> [Data] {
        pendingBytes.append(newBytes)
        var completeLines: [Data] = []
        while let newlineIndex = pendingBytes.firstIndex(of: 0x0A) {
            let lineData = pendingBytes[pendingBytes.startIndex..<newlineIndex]
            if !lineData.isEmpty {
                completeLines.append(Data(lineData))
            }
            pendingBytes.removeSubrange(pendingBytes.startIndex...newlineIndex)
        }
        return completeLines
    }
}
