//
//  WindowCases.swift
//  cognify-ui-snapshots
//
//  Snapshot cases for the full window's shell (Cognify Phase 1): the
//  sidebar (Today, Learn, Map, Practice, the Library's subjects, Chats,
//  Settings), the four screens, a subject page's cards, and the
//  conversation with a reply in the tutor's prose (New York 15/22).
//
//  Every case draws the real views from plain sample values. What can't be
//  drawn offscreen (README, "What can't be snapshotted") is left out: the
//  system sidebar's Liquid Glass and search field, ScrollViews (each
//  screen's pure `…ScreenContent` is drawn instead of its scrolling page),
//  the composer (glass and a TextField) and the instructions editor.
//

import SwiftUI

func windowSnapshotCases() -> [UISnapshotCase] {
    // The window's default size is 1040 × 700 with a 300 pt sidebar, so the
    // detail pane is about 740 wide.
    let detailWidth: CGFloat = 740
    return [
        UISnapshotCase("window-shell-today", size: CGSize(width: 1040, height: 700)) {
            WindowShellSample(detailWidth: detailWidth)
        },
        UISnapshotCase("window-sidebar", size: CGSize(width: 300, height: 860)) {
            WindowSidebarSample()
        },
        UISnapshotCase("window-today", size: CGSize(width: detailWidth, height: 1500)) {
            WindowScreenPage { TodayScreenContent(date: WindowSampleData.eveningDate) }
        },
        UISnapshotCase("window-today-wide", size: CGSize(width: 960, height: 1450)) {
            WindowScreenPage { TodayScreenContent(date: WindowSampleData.morningDate) }
        },
        // The whole start page: its length, language and subject chips push the plan down.
        UISnapshotCase("window-learn", size: CGSize(width: detailWidth, height: 1280)) {
            WindowScreenPage { LearnScreenContent(onStartChat: {}, pushToTalkKeyName: "fn") }
        },
        UISnapshotCase("window-map", size: CGSize(width: detailWidth, height: 860)) {
            // 0.8 s in: the "ready to learn" pulse at its brightest.
            WindowScreenPage { KnowledgeMapScreenContent(fixedTime: 0.8) }
        },
        // Tall enough for the whole Practice page (its header and the skill list under the card).
        UISnapshotCase("window-practice", size: CGSize(width: detailWidth, height: 1180)) {
            WindowScreenPage { PracticeScreenContent() }
        },
        UISnapshotCase("window-subject-page", size: CGSize(width: detailWidth, height: 800)) {
            WindowSubjectPageSample()
        },
        UISnapshotCase("window-conversation", size: CGSize(width: 760, height: 560)) {
            WindowConversationSample(proseStyle: .tutorProse, horizontalPadding: 32)
                .padding(.top, 12)
                .frame(maxHeight: .infinity, alignment: .top)
        },
        UISnapshotCase("window-conversation-maths", size: CGSize(width: 1160, height: 620)) { WindowConversationMathsSample() },
        UISnapshotCase("window-conversation-island-vs-window", size: CGSize(width: 1160, height: 640)) {
            WindowProseComparisonSample()
        },
    ]
}

// MARK: - Page Frame

/// A screen's content with the margins its scrolling page gives it
/// (FullWindowScreenScroll), at its own height, as a scroll view lays it out.
private struct WindowScreenPage<Content: View>: View {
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

// MARK: - Shell

/// The window at its default size: the sidebar's rows, and Today in the
/// detail pane under a stand-in title bar (the real one is AppKit's).
private struct WindowShellSample: View {
    let detailWidth: CGFloat

    var body: some View {
        HStack(spacing: 0) {
            WindowSidebarSample()
                .frame(width: 300)
            VStack(spacing: 0) {
                HStack {
                    Text("Today")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                    Spacer()
                }
                .padding(.horizontal, 20)
                .frame(height: 52)
                // The top of the page, as the window opens on it (the rest scrolls).
                WindowScreenPage { TodayScreenContent(date: WindowSampleData.eveningDate) }
                    .frame(width: detailWidth, height: 648, alignment: .top)
                    .clipped()
            }
            .frame(width: detailWidth)
            .background(CognifyDesign.Palette.windowBackground)
        }
    }
}

/// The sidebar's rows as they stack in the system sidebar, on a stand-in
/// for its panel (the real one is Liquid Glass, which doesn't draw offscreen).
/// The horizontal geometry is the app's, measured in a NavigationSplitView
/// laid out offscreen (FullWindowSidebarMetrics): the glass spans the
/// column, the search field and every row are 10 pt in from its edges, and
/// a section's title is 20 pt in (its header view is 14 pt in, the label
/// pads 6 more).
private struct WindowSidebarSample: View {
    private typealias Sample = WindowSampleData

    /// The section header's view sits this much further in than the rows.
    private static let sectionHeaderExtraInset: CGFloat = 14 - FullWindowSidebarMetrics.rowEdgeInset

    var body: some View {
        VStack(spacing: 0) {
            // minHeight 0: the list's area can be shorter than its rows.
            rows
                .frame(maxWidth: .infinity, minHeight: 0, maxHeight: .infinity, alignment: .topLeading)
                .clipped()
            // Pinned under the list, as the app's safeAreaInset does: in a
            // short window the rows scroll (here: are cut) above it.
            SidebarSettingsButton(action: {})
                .padding(.vertical, 10)
        }
        .padding(.horizontal, FullWindowSidebarMetrics.rowEdgeInset)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(CognifyDesign.Palette.surface1)
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        )
    }

    private var rows: some View {
        VStack(alignment: .leading, spacing: 2) {
            // Where the search field sits.
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(Color.white.opacity(0.06))
                .frame(height: 28)
                .overlay(alignment: .leading) {
                    Label("Search", systemImage: "magnifyingglass")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                        .padding(.leading, 8)
                }
                .padding(.top, 44)
                .padding(.bottom, 10)
            ForEach(FullWindowDestination.screens, id: \.self) { screen in
                SidebarDestinationRow(destination: screen, isSelected: screen == .today, onSelect: {})
            }
            SidebarSectionHeader("Library")
                .padding(.leading, Self.sectionHeaderExtraInset)
                .padding(.top, 12)
                .padding(.bottom, 4)
            ProjectSidebarRow(project: Sample.computerNetworks, isSelected: false, isExpanded: true, isPreparing: false, needsApproval: false, onOpen: {}, onToggleExpanded: {})
            ForEach(Sample.computerNetworksChats) { chat in
                ChatRowView(chat: chat, density: .sidebar, onSelect: {})
                    .padding(.leading, 14)
            }
            SidebarActionRow(title: "New Chat in Computer Networks", systemImageName: "plus", isIndented: true, action: {})
            ProjectSidebarRow(project: Sample.engineeringMathematics, isSelected: false, isExpanded: false, isPreparing: false, needsApproval: true, onOpen: {}, onToggleExpanded: {})
            SidebarActionRow(title: "New Subject…", systemImageName: "folder.badge.plus", action: {})
            SidebarSectionHeader("Chats")
                .padding(.leading, Self.sectionHeaderExtraInset)
                .padding(.top, 12)
                .padding(.bottom, 4)
            ChatRowView(chat: Sample.inequalitiesChat, density: .sidebar, onSelect: {})
            ChatRowView(chat: Sample.obsidianChat, density: .sidebar, onSelect: {})
        }
    }
}

// MARK: - Subject Page

/// A subject's page without its scroll view and instructions editor: the
/// header, then the Lessons, Materials and Chats cards with sample rows.
private struct WindowSubjectPageSample: View {
    private typealias Sample = WindowSampleData

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(alignment: .center, spacing: 14) {
                ProjectAvatarView(projectName: Sample.computerNetworks.name, diameter: 52)
                VStack(alignment: .leading, spacing: 4) {
                    OverlineLabel("Subject")
                    Text(Sample.computerNetworks.name)
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                    Text(ProjectCountsText.text(for: Sample.computerNetworks))
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                }
                Spacer(minLength: 12)
                HStack(spacing: 8) {
                    Button(action: {}) { Label("New Chat", systemImage: "square.and.pencil") }
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                    Button(action: {}) { Label("Prepare a Lesson…", systemImage: "sparkles") }
                        .buttonStyle(CognifyProminentCapsuleButtonStyle())
                }
            }
            ProjectPageCard(title: "Lessons", accessory: {
                Button(action: {}) { Label("Prepare", systemImage: "plus") }
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
            }) {
                VStack(spacing: 2) {
                    ProjectLessonRow(lesson: Sample.readyLesson, prepJob: nil, resumesInChat: nil, isStarting: false, onStart: {}, onOpenPlan: {}, onCancel: { _ in }, onPrepareAgain: { _ in }, onShowInFinder: {})
                    ProjectLessonRow(lesson: Sample.preparingLesson, prepJob: Sample.preparingJob, resumesInChat: nil, isStarting: false, onStart: {}, onOpenPlan: {}, onCancel: { _ in }, onPrepareAgain: { _ in }, onShowInFinder: {})
                }
                .rowsBleedToCardPadding()
            }
            ProjectPageCard(title: "Materials", isHighlighted: true, accessory: {
                HStack(spacing: 6) {
                    Button(action: {}) { Label("Add Files…", systemImage: "plus") }
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    Button(action: {}) { Label("Link a Folder…", systemImage: "link") }
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                }
            }) {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(Sample.materials) { material in
                        ProjectMaterialRow(material: material, onOpen: {}, onRemove: {})
                    }
                }
                .rowsBleedToCardPadding()
            }
            ProjectPageCard(title: "Chats", accessory: {
                Button(action: {}) { Label("New Chat", systemImage: "plus") }
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
            }) {
                VStack(spacing: 0) {
                    ForEach(Sample.computerNetworksChats) { chat in
                        ChatRowView(chat: chat, density: .sidebar, onSelect: {})
                    }
                }
                .rowsBleedToCardPadding()
            }
        }
        .padding(.horizontal, 32)
        .padding(.top, 18)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

// MARK: - Conversation

/// A short exchange in the full window: a spoken question, a reply in the
/// tutor's prose (paragraphs, a heading, a list, inline code, a citation
/// chip, a code block in SF Mono 12.5, a canvas chip), a typed follow-up,
/// and the thinking dots with their shimmer.
private struct WindowConversationSample: View {
    let proseStyle: MarkdownProseStyle
    let horizontalPadding: CGFloat

    private typealias Sample = WindowSampleData

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(Sample.conversation) { chatMessage in
                ConversationMessageRow(
                    chatMessage: chatMessage,
                    screenshots: [],
                    screenshotsFolderPath: nil,
                    openScreenshot: { _ in },
                    canvases: chatMessage.canvasNumbers == nil ? [] : [Sample.numberLineCanvas],
                    openCanvas: { _ in },
                    lessonUnitLabel: nil
                )
            }
            ReplyThinkingIndicator(fixedTime: 0.5)
                .padding(.vertical, 4)
        }
        .environment(\.markdownProseStyle, proseStyle)
        .padding(.horizontal, horizontalPadding)
    }
}

/// The same reply in both styles: SF Pro in the island (left, at the
/// expanded island's width), New York in the window (right).
private struct WindowProseComparisonSample: View {
    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            VStack(alignment: .leading, spacing: 14) {
                SnapshotSectionTitle("Island: SF Pro 14 (unchanged)")
                    .padding(.horizontal, 28)
                WindowConversationSample(proseStyle: .interface, horizontalPadding: 28)
            }
            .padding(.vertical, 20)
            // The island's black runs the case's whole height, not just the messages'.
            .frame(width: 560, alignment: .top)
            .frame(maxHeight: .infinity, alignment: .top)
            .background(CognifyDesign.Palette.notchBlack)
            VStack(alignment: .leading, spacing: 14) {
                SnapshotSectionTitle("Window: New York 15 on a 22 pt line")
                    .padding(.horizontal, 32)
                WindowConversationSample(proseStyle: .tutorProse, horizontalPadding: 32)
            }
            .frame(width: 600, alignment: .top)
            .padding(.vertical, 20)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }
}

// MARK: - Sample Data

private enum WindowSampleData {
    static let eveningDate = sampleDate(hour: 18, minute: 40)
    static let morningDate = sampleDate(hour: 8, minute: 15)

    private static func sampleDate(hour: Int, minute: Int) -> Date {
        Calendar.current.date(from: DateComponents(year: 2026, month: 11, day: 13, hour: hour, minute: minute)) ?? Date()
    }

    private static let now = "2026-11-13T13:10:00.000Z"
    private static let earlier = "2026-11-12T09:30:00.000Z"

    /// Its counts match what the samples show of it: the two chats under it
    /// in the sidebar and on its page, the three materials, the two lessons.
    static let computerNetworks = ProjectSummary(
        projectId: "sample-networks", name: "Computer Networks", folderPath: "/tmp/Computer Networks",
        createdAt: earlier, updatedAt: now, instructions: "", defaultModel: nil,
        materialCount: 3, chatCount: 2, lessonCount: 2
    )
    static let engineeringMathematics = ProjectSummary(
        projectId: "sample-maths", name: "Engineering Mathematics", folderPath: "/tmp/Engineering Mathematics",
        createdAt: earlier, updatedAt: now, instructions: "", defaultModel: nil,
        materialCount: 3, chatCount: 2, lessonCount: 1
    )

    private static func chat(_ title: String, preview: String, role: String, at timestamp: String, readAt: String, projectID: String?) -> CompanionChatSummary {
        CompanionChatSummary(
            sessionId: "sample-\(title)", displayTitle: title, folderPath: "/tmp/\(title)",
            createdAt: earlier, updatedAt: timestamp, previewText: preview, lastMessageRole: role,
            lastMessageAt: timestamp, lastReadAt: readAt, latestScreenshotPath: nil, projectId: projectID
        )
    }

    static let slowStartChat = chat("TCP slow start", preview: "So the window doubles every round trip until…", role: "assistant", at: earlier, readAt: now, projectID: "sample-networks")
    static let dnsCachingChat = chat("DNS caching", preview: "Why does my laptop still go to the old address?", role: "user", at: "2026-11-11T16:20:00.000Z", readAt: now, projectID: "sample-networks")
    /// Computer Networks' chats, newest first (the sidebar's order).
    static let computerNetworksChats = [slowStartChat, dnsCachingChat]
    /// Unread: its reply is newer than when it was last seen.
    static let inequalitiesChat = chat("Flipping inequalities", preview: "Because dividing by a negative reverses the order…", role: "assistant", at: now, readAt: earlier, projectID: nil)
    static let obsidianChat = chat("Obsidian sync", preview: "Turn on Sync in Settings › Core plugins", role: "user", at: earlier, readAt: now, projectID: nil)

    static let readyLesson = LessonSummary(
        lessonId: "sample-lesson-1", projectId: "sample-networks", folderName: "001 TCP congestion control",
        title: "TCP congestion control", taskType: .explain, unitCount: 7, status: .ready, createdAt: earlier
    )
    static let preparingLesson = LessonSummary(
        lessonId: "sample-lesson-2", projectId: "sample-networks", folderName: "002 DNS lookups",
        title: "How DNS finds a site", taskType: .explain, unitCount: 5, status: .preparing, createdAt: now
    )
    static let preparingJob = PrepJob(
        jobId: "sample-job", projectId: "sample-networks", lessonId: "sample-lesson-2", lessonFolderName: "002 DNS lookups",
        taskType: .explain, request: "Teach me how DNS finds a site", focus: nil, materialIds: nil, verifyPlan: false,
        status: .preparing, unitsDone: 3, unitsTotal: 5, currentActivity: "Unit 4 of 5: Caching",
        createdAt: now, updatedAt: now, errorMessage: nil, queuedBy: "user"
    )

    static let materials = [
        StoredMaterial(
            materialId: "m1", title: "Kurose & Ross, Computer Networking", fileName: "kurose.pdf", filePath: "/tmp/kurose.pdf",
            linkId: nil, kind: .pdf, pageCount: 852, status: .indexed, errorMessage: nil, sourceSize: 24_800_000,
            sourceModifiedAt: earlier, indexedAt: earlier
        ),
        StoredMaterial(
            materialId: "m2", title: "Lecture 7: Congestion", fileName: "lecture-7.pptx", filePath: "/tmp/lecture-7.pptx",
            linkId: nil, kind: .slides, pageCount: 38, status: .indexed, errorMessage: nil, sourceSize: 5_200_000,
            sourceModifiedAt: earlier, indexedAt: earlier
        ),
        // Indexed, not "Reading…": that row's spinner is an AppKit
        // ProgressView, which draws as a "prohibited" box offscreen.
        StoredMaterial(
            materialId: "m3", title: "Networks notes", fileName: "networks.md", filePath: "/tmp/vault/networks.md",
            linkId: "link-1", kind: .note, pageCount: 12, status: .indexed, errorMessage: nil, sourceSize: 18_000,
            sourceModifiedAt: earlier, indexedAt: now
        ),
    ]

    static let numberLineCanvas = CanvasSummary(
        number: 1, title: "Number line: the order flips",
        background: CanvasBackgroundInfo(kind: "board", screenshotNumber: nil, displayNumber: nil, imagePixelWidth: nil, imagePixelHeight: nil, imagePath: nil, mainDisplayHeight: nil),
        theme: "dark", createdBy: "claude", updatedAt: now
    )

    static let conversation: [CompanionChatMessage] = [
        CompanionChatMessage(
            role: "user", text: "Why do we flip the inequality sign when we divide by a negative?",
            inputMode: "voice", completionStatus: "complete", timestamp: "2026-11-13T13:05:00.000Z"
        ),
        CompanionChatMessage(
            role: "assistant",
            text: """
            Because dividing by a negative **reverses the order** of numbers on the number line.

            Take 2 < 5, which is true. Multiply both sides by −1 and you get −2 and −5, but now −2 sits to the *right* of −5, so −2 > −5. The order flipped, so the sign has to flip with it [Stroud, p. 112](cite:m2?page=130).

            ### Try it on yours

            1. Start with −3x < 12.
            2. Divide both sides by −3, and flip the sign: x > −4.
            3. Check with x = 0: −3 × 0 = 0, and 0 < 12 is true.

            If you'd like to test a few values yourself, `x > -4` should match every one:

            ```python
            for x in [-5, -4, 0, 3]:
                print(x, -3 * x < 12)
            ```
            """,
            inputMode: nil, completionStatus: "complete", canvasNumbers: [1], timestamp: "2026-11-13T13:05:20.000Z"
        ),
        CompanionChatMessage(
            role: "user", text: "So −x > 3 means x < −3?",
            inputMode: "typed", completionStatus: "complete", timestamp: "2026-11-13T13:06:10.000Z"
        ),
    ]
}

// MARK: - Maths in Replies

/// A reply with maths in it, in both prose styles. Its formulas are drawn
/// with COGNIFY_SNAPSHOT_RENDERS_MATH=1 (as practice-card-real-maths), and
/// read as plain text without.
private struct WindowConversationMathsSample: View {
    private static let reply = """
    Complete the square. Half of $-6$ is $-3$, and $(-3)^2 = 9$, so add and take away 9:

    $$x^2 - 6x + 5 = (x - 3)^2 - 4$$

    1. Set it to zero: $(x - 3)^2 = 4$.
    2. Take **both** roots: $x - 3 = \\pm 2$.
    3. So $x = 5$ or $x = 1$.

    In general that gives $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$. The book is still $20, and `$x$` in code stays as it is.
    """

    private let drawsPictures: Bool

    init() {
        drawsPictures = ProcessInfo.processInfo.environment["COGNIFY_SNAPSHOT_RENDERS_MATH"] == "1"
        guard drawsPictures else { return }
        let formulas = [MarkdownProseStyle.interface, .tutorProse].flatMap { MarkdownMaths(markdown: Self.reply, fontSize: $0.mathsFontSize).formulas }
        _ = MathFormulaRenderer.shared.drawSynchronouslyForTools(Array(Set(formulas)), timeout: 30)
        MathFormulaRenderer.shared.isEnabled = false
    }

    var body: some View {
        HStack(alignment: .top, spacing: 40) {
            SnapshotLabeled("The window (New York)") { sample(.tutorProse) }
            SnapshotLabeled("The island (SF Pro)") { sample(.interface) }
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(CognifyDesign.Palette.windowBackground)
    }

    private func sample(_ style: MarkdownProseStyle) -> some View {
        AssistantMessageText(text: Self.reply)
            .environment(\.markdownProseStyle, style)
            .environment(\.mathPromptDrawing, drawsPictures ? .pictures : .readableText)
            .frame(width: 520)
    }
}
