//
//  ConversationView.swift
//  Curzor
//
//  The active chat's conversation, shared by the expanded island and the
//  full app window: the messages, then the composer.
//
//    reply text, full width            ← assistant: no bubble, silver text
//    4:33 PM  ⧉                          meta line, copy on hover
//                          ┌────────┐
//                          │ stop   │ ← user: graphite bubble, tail corner
//                          └───────╯
//    ( 🎙 Hold Control + Option to talk )  ( ⌨ Type… )
//
//  Both views show the one active chat (the coordinator owns it), so the
//  island and the window never disagree. Each view reports when it's on
//  screen, which is what marks replies as read.
//
//  Phase 6: in a project chat, a reply's citation chips open the cited
//  material at its page; a lesson's narration is marked as the lesson's;
//  in the full window the lesson controls sit above the composer while the
//  chat plays a lesson (the island puts them under the chat's title).
//

import AppKit
import SwiftUI

struct ConversationMessageList: View {
    @ObservedObject var companionCoordinator: CompanionCoordinator
    var horizontalPadding: CGFloat = 20
    /// Observed so a reply's canvas chips appear once the chat's canvases are listed.
    @ObservedObject private var canvasSession: CanvasSession
    /// Observed so a lesson's narration is labelled with its unit once the lesson is loaded.
    @ObservedObject private var projectsSession: ProjectsSession

    init(companionCoordinator: CompanionCoordinator, horizontalPadding: CGFloat = 20) {
        self.companionCoordinator = companionCoordinator
        self.horizontalPadding = horizontalPadding
        _canvasSession = ObservedObject(wrappedValue: companionCoordinator.canvasSession)
        _projectsSession = ObservedObject(wrappedValue: companionCoordinator.projectsSession)
    }

    private static let streamingReplyAnchorID = "streaming-reply"
    private static let bottomAnchorID = "conversation-bottom"
    /// False once the user scrolls up to read; streaming text then stops
    /// pulling the list down until they scroll back to the bottom (or send).
    @State private var isFollowingBottom = true

    var body: some View {
        ScrollViewReader { scrollViewProxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if companionCoordinator.activeChatMessages.isEmpty && !companionCoordinator.isReplyInProgress && !isShowingLiveTranscript {
                        emptyState
                    }

                    ForEach(companionCoordinator.activeChatMessages) { chatMessage in
                        ConversationMessageRow(
                            chatMessage: chatMessage,
                            screenshots: screenshots(for: chatMessage),
                            screenshotsFolderPath: companionCoordinator.activeChatScreenshotsFolderPath,
                            openScreenshot: companionCoordinator.openScreenshot(number:),
                            canvases: (chatMessage.canvasNumbers ?? []).compactMap { canvasSession.canvas(number: $0) },
                            openCanvas: { canvasNumber in Task { await canvasSession.openCanvas(number: canvasNumber) } },
                            lessonUnitLabel: lessonUnitLabel(for: chatMessage)
                        )
                        .id(chatMessage.id)
                    }

                    if isShowingLiveTranscript {
                        // What they're saying, as they say it: a ghost of the bubble it becomes.
                        UserMessageBubble(text: companionCoordinator.liveTranscriptText, wasSpoken: true)
                            .opacity(0.5)
                    }

                    if companionCoordinator.isReplyInProgress {
                        Group {
                            if companionCoordinator.streamingReplyText.isEmpty {
                                VoiceBars(mode: .thinking)
                                    .padding(.vertical, 4)
                            } else {
                                AssistantMessageText(text: companionCoordinator.streamingReplyText)
                            }
                        }
                        .id(Self.streamingReplyAnchorID)
                    }

                    Color.clear.frame(height: 1).id(Self.bottomAnchorID)
                }
                .padding(.horizontal, horizontalPadding)
                .padding(.vertical, 12)
            }
            .defaultScrollAnchor(.bottom)
            // Messages fade out under the header instead of being cut off.
            .mask(
                LinearGradient(
                    stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.05), .init(color: .black, location: 1)],
                    startPoint: .top,
                    endPoint: .bottom
                )
            )
            .modifier(BottomFollowingTracker(isFollowingBottom: $isFollowingBottom))
            .onChange(of: companionCoordinator.streamingReplyText) { _, _ in
                guard isFollowingBottom else { return }
                scrollViewProxy.scrollTo(Self.bottomAnchorID, anchor: .bottom)
            }
            .onChange(of: companionCoordinator.activeChatMessages.count) { _, _ in
                // A new message (usually the user's own) always shows.
                isFollowingBottom = true
                scrollViewProxy.scrollTo(Self.bottomAnchorID, anchor: .bottom)
            }
            .onChange(of: companionCoordinator.liveTranscriptText) { _, _ in
                guard isFollowingBottom else { return }
                scrollViewProxy.scrollTo(Self.bottomAnchorID, anchor: .bottom)
            }
            .onChange(of: companionCoordinator.activeChatSessionID) { _, _ in
                isFollowingBottom = true
                scrollViewProxy.scrollTo(Self.bottomAnchorID, anchor: .bottom)
            }
        }
        // A citation chip opens its material, from the chat's project.
        .opensMaterialCitations { [companionCoordinator] citation in
            companionCoordinator.projectsSession.openCitation(citation, inProject: companionCoordinator.activeChatSummary?.projectId)
        }
    }

    /// "Lesson · Slow start" for a lesson's narration (just "Lesson" until the lesson is loaded); nil otherwise.
    private func lessonUnitLabel(for chatMessage: CompanionChatMessage) -> String? {
        guard let lessonUnitID = chatMessage.lessonUnitId else { return nil }
        guard let unitTitle = projectsSession.activeChatLesson?.units.first(where: { $0.unitID == lessonUnitID })?.title else { return "Lesson" }
        return "Lesson · \(unitTitle)"
    }

    private var isShowingLiveTranscript: Bool {
        let activityState = companionCoordinator.activityState
        return (activityState == .listening || activityState == .transcribing)
            && !companionCoordinator.liveTranscriptText.isEmpty
    }

    private var emptyState: some View {
        VStack(spacing: 6) {
            Text("Nothing here yet")
                .font(CurzorDesign.Typography.rowTitle)
                .foregroundStyle(CurzorDesign.Palette.secondaryText)
            Text("Hold Control + Option and talk, or type below.")
                .font(CurzorDesign.Typography.body)
                .foregroundStyle(CurzorDesign.Palette.tertiaryText)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 90)
    }

    private func screenshots(for chatMessage: CompanionChatMessage) -> [StoredScreenshot] {
        (chatMessage.screenshotNumbers ?? []).compactMap { companionCoordinator.activeChatScreenshotsByNumber[$0] }
    }
}

// MARK: - Messages

private struct ConversationMessageRow: View {
    let chatMessage: CompanionChatMessage
    let screenshots: [StoredScreenshot]
    let screenshotsFolderPath: String?
    let openScreenshot: (Int) -> Void
    /// Canvases this reply drew on: chips that open them again.
    var canvases: [CanvasSummary] = []
    var openCanvas: (Int) -> Void = { _ in }
    /// A lesson's narration: which unit it presented.
    var lessonUnitLabel: String? = nil

    @State private var isHovered = false

    var body: some View {
        if chatMessage.isFromUser {
            VStack(alignment: .trailing, spacing: 6) {
                screenshotStrip
                UserMessageBubble(text: chatMessage.text, wasSpoken: chatMessage.inputMode == "voice")
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        } else {
            VStack(alignment: .leading, spacing: 6) {
                if let lessonUnitLabel {
                    Label(lessonUnitLabel, systemImage: "graduationcap.fill")
                        .font(CurzorDesign.Typography.meta)
                        .foregroundStyle(CurzorDesign.Palette.tertiaryText)
                        .lineLimit(1)
                }
                if !chatMessage.text.isEmpty {
                    AssistantMessageText(text: chatMessage.text)
                }
                screenshotStrip
                if !canvases.isEmpty {
                    HStack(spacing: 6) {
                        ForEach(canvases) { canvas in
                            CanvasChip(canvas: canvas) { openCanvas(canvas.number) }
                        }
                    }
                }
                if chatMessage.completionStatus == "interrupted" {
                    Text("INTERRUPTED")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(1.2)
                        .foregroundStyle(CurzorDesign.Palette.tertiaryText)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .overlay(Capsule().strokeBorder(CurzorDesign.Palette.hoverRim, lineWidth: 1))
                }
                metaLine
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .onHover { isHovered = $0 }
        }
    }

    /// "4:33 PM", and a copy button while hovering.
    private var metaLine: some View {
        HStack(spacing: 8) {
            if let sentAt = ChatTimestampFormatter.date(fromISO8601: chatMessage.timestamp) {
                Text(sentAt.formatted(date: .omitted, time: .shortened))
                    .font(CurzorDesign.Typography.meta)
                    .foregroundStyle(CurzorDesign.Palette.tertiaryText)
            }
            if !chatMessage.text.isEmpty {
                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(chatMessage.text, forType: .string)
                } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(CurzorDesign.Palette.tertiaryText)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Copy")
                .opacity(isHovered ? 1 : 0)
            }
        }
        .animation(.easeOut(duration: 0.12), value: isHovered)
    }

    @ViewBuilder
    private var screenshotStrip: some View {
        if !screenshots.isEmpty, let screenshotsFolderPath {
            HStack(spacing: 6) {
                ForEach(screenshots, id: \.number) { screenshot in
                    if let fileName = screenshot.displays.first?.fileName {
                        Button { openScreenshot(screenshot.number) } label: {
                            ScreenshotThumbnailView(
                                imagePath: (screenshotsFolderPath as NSString).appendingPathComponent(fileName),
                                size: CGSize(width: 76, height: 48)
                            )
                        }
                        .buttonStyle(.plain)
                        .help(screenshot.description.map { "Screenshot \(screenshot.number) · \($0)" } ?? "Screenshot \(screenshot.number)")
                        .pointingHandCursorOnHover()
                    }
                }
            }
        }
    }
}

/// A reply: silver markdown straight on the black, no bubble.
private struct AssistantMessageText: View {
    let text: String

    var body: some View {
        MarkdownMessageView(markdownText: text)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The user's message: a graphite bubble on the right, its bottom-right
/// corner tightened into a tail.
struct UserMessageBubble: View {
    let text: String
    let wasSpoken: Bool

    private var bubbleShape: UnevenRoundedRectangle {
        let radius = CurzorDesign.Metrics.messageBubbleCornerRadius
        return UnevenRoundedRectangle(
            topLeadingRadius: radius,
            bottomLeadingRadius: radius,
            bottomTrailingRadius: 6,
            topTrailingRadius: radius,
            style: .continuous
        )
    }

    var body: some View {
        HStack(alignment: .bottom, spacing: 6) {
            Spacer(minLength: 60)
            if wasSpoken {
                Image(systemName: "mic.fill")
                    .font(.system(size: 9))
                    .foregroundStyle(CurzorDesign.Palette.tertiaryText)
                    .padding(.bottom, 9)
            }
            Text(MessageMarkdown.renderInline(text))
                .font(CurzorDesign.Typography.messageBody)
                .foregroundStyle(CurzorDesign.Palette.primaryText)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 13)
                .padding(.vertical, 8)
                .background(bubbleShape.fill(CurzorDesign.Palette.userBubble))
                .overlay(bubbleShape.strokeBorder(CurzorDesign.Palette.hoverRim, lineWidth: 1))
        }
    }
}

enum MessageMarkdown {
    /// For the user's own messages: bold, italics, inline code and links
    /// render, everything else stays as typed. Replies use MarkdownMessageView.
    static func renderInline(_ messageText: String) -> AttributedString {
        let markdownOptions = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: messageText, options: markdownOptions)) ?? AttributedString(messageText)
    }
}

// MARK: - Composer

/// Talk or type. Idle: a wide "hold to talk" capsule and a small "Type…"
/// field. Once the field is focused or holds a draft, the field takes the
/// width and talking shrinks to a mic circle.
struct ConversationComposer: View {
    @ObservedObject var companionCoordinator: CompanionCoordinator
    @Binding var draft: String
    /// Reports whether the text field has keyboard focus.
    var onTextInputActiveChange: (Bool) -> Void = { _ in }
    /// The full window: the lesson controls go above the composer while the chat plays a lesson
    /// (the expanded island has them under the chat's title instead).
    var showsLessonControls = false

    @FocusState private var isFieldFocused: Bool

    private static let controlHeight: CGFloat = 38

    private var draftIsEmpty: Bool { draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var isTypingMode: Bool { isFieldFocused || !draftIsEmpty }
    private var isListening: Bool { companionCoordinator.activityState == .listening }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if showsLessonControls {
                LessonControlsView(projectsSession: companionCoordinator.projectsSession, style: .window)
                    .padding(.bottom, 4)
            }
            if !companionCoordinator.queuedManualScreenSets.isEmpty {
                queuedScreenshotsChip
            }
            if let bridgeStatusMessage {
                Label(bridgeStatusMessage.text, systemImage: bridgeStatusMessage.isProblem ? "exclamationmark.triangle.fill" : "hourglass")
                    .font(CurzorDesign.Typography.meta)
                    .foregroundStyle(bridgeStatusMessage.isProblem ? CurzorDesign.Palette.problem : CurzorDesign.Palette.secondaryText)
                    .lineLimit(2)
                    .padding(.leading, 4)
            }
            if let lastErrorMessage = companionCoordinator.lastErrorMessage {
                Text(lastErrorMessage)
                    .font(CurzorDesign.Typography.meta)
                    .foregroundStyle(CurzorDesign.Palette.problem)
                    .lineLimit(2)
                    .padding(.leading, 4)
            }
            GlassControlGroup(spacing: 10) {
                HStack(alignment: .bottom, spacing: 10) {
                    talkControl
                    typeField
                }
            }
            Text(isListening ? "Release to send" : " ")
                .font(CurzorDesign.Typography.meta)
                .foregroundStyle(CurzorDesign.Palette.tertiaryText)
                .padding(.leading, 16)
        }
        .animation(CurzorDesign.Motion.islandOpen, value: isTypingMode)
        .animation(.easeOut(duration: 0.15), value: isListening)
        .onChange(of: isFieldFocused) { _, isFocused in onTextInputActiveChange(isFocused) }
        // A message that couldn't go comes back into the field (unless something new is being typed).
        .onChange(of: companionCoordinator.unsentTypedMessage) { _, unsentText in
            guard let unsentText, draftIsEmpty else { return }
            draft = unsentText
            companionCoordinator.unsentTypedMessage = nil
        }
        .onDisappear { onTextInputActiveChange(false) }
    }

    /// Shown while Claude is starting, or can't start (no Claude Code login, Node missing…).
    private var bridgeStatusMessage: (text: String, isProblem: Bool)? {
        switch companionCoordinator.claudeBridgeStatus {
        case .ready: nil
        case .notStarted, .starting: ("Starting Claude…", false)
        case .failed(let reason): ("Claude isn't available: \(reason)", true)
        }
    }

    // MARK: Talk

    @ViewBuilder
    private var talkControl: some View {
        if isTypingMode {
            // Back to talking: leaves the field (the draft is kept).
            Button(action: { isFieldFocused = false }) {
                Image(systemName: "mic.fill")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(CurzorDesign.Palette.primaryText)
                    .frame(width: Self.controlHeight, height: Self.controlHeight)
                    .glassControl(in: Circle())
            }
            .buttonStyle(.plain)
            .help("Hold Control + Option to talk")
        } else {
            HStack(spacing: 9) {
                if isListening {
                    VoiceBars(mode: .microphone)
                    Text("Listening…")
                } else {
                    Image(systemName: "mic.fill")
                        .font(.system(size: 12, weight: .semibold))
                    Text("Hold Control + Option to talk")
                }
            }
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(CurzorDesign.Palette.primaryText)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity)
            .frame(height: Self.controlHeight)
            .glassControl(in: Capsule())
            .help("Hold Control + Option anywhere and talk; let go to send")
        }
    }

    // MARK: Type

    private var typeField: some View {
        let fieldShape = RoundedRectangle(cornerRadius: Self.controlHeight / 2, style: .continuous)
        return HStack(alignment: .bottom, spacing: 8) {
            if !isTypingMode {
                Image(systemName: "keyboard")
                    .font(.system(size: 12))
                    .foregroundStyle(CurzorDesign.Palette.secondaryText)
                    .frame(height: 20)
            }
            TextField("Type…", text: $draft, axis: .vertical)
                .textFieldStyle(.plain)
                .font(CurzorDesign.Typography.messageBody)
                .foregroundStyle(CurzorDesign.Palette.primaryText)
                .lineLimit(1...5)
                .focused($isFieldFocused)
                .onSubmit(sendDraft)
                .frame(minHeight: 20)
            if isTypingMode {
                sendOrStopButton
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, isTypingMode ? 6 : 14)
        .padding(.vertical, 9)
        .frame(minHeight: Self.controlHeight)
        .frame(maxWidth: isTypingMode ? .infinity : 150)
        .glassControl(in: fieldShape)
    }

    @ViewBuilder
    private var sendOrStopButton: some View {
        if companionCoordinator.isReplyInProgress && draftIsEmpty {
            Button(action: companionCoordinator.cancelActiveReplyIfAny) {
                Image(systemName: "stop.fill")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(CurzorDesign.Palette.primaryText)
                    .frame(width: 26, height: 26)
                    .background(Circle().fill(CurzorDesign.Palette.selectedFill))
            }
            .buttonStyle(.plain)
            .help("Stop the reply")
            .offset(y: 3)
        } else {
            Button(action: sendDraft) {
                Image(systemName: "arrow.up")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(.white.opacity(draftIsEmpty ? 0.35 : 1))
                    .frame(width: 26, height: 26)
                    .background(Circle().fill(draftIsEmpty ? CurzorDesign.Palette.hoverFill : CurzorDesign.Palette.accent))
            }
            .buttonStyle(.plain)
            .disabled(draftIsEmpty || companionCoordinator.claudeBridgeStatus != .ready)
            .help("Send")
            .offset(y: 3)
        }
    }

    private func sendDraft() {
        guard !draftIsEmpty, companionCoordinator.claudeBridgeStatus == .ready else { return }
        companionCoordinator.sendTypedMessage(draft)
        draft = ""
    }

    // MARK: Queue

    private var queuedScreenshotsChip: some View {
        let queuedCount = companionCoordinator.queuedManualScreenSets.count
        return HStack(spacing: 8) {
            Image(systemName: "camera.fill")
                .font(.system(size: 10))
            Text(queuedCount == 1 ? "1 screenshot goes with your next message" : "\(queuedCount) screenshots go with your next message")
            Button("Clear", action: companionCoordinator.clearQueuedScreenshots)
                .buttonStyle(.plain)
                .foregroundStyle(CurzorDesign.Palette.primaryText)
                .pointingHandCursorOnHover()
        }
        .font(CurzorDesign.Typography.meta)
        .foregroundStyle(CurzorDesign.Palette.secondaryText)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(Capsule().fill(CurzorDesign.Palette.hoverFill))
        .overlay(Capsule().strokeBorder(CurzorDesign.Palette.hoverRim, lineWidth: 1))
    }
}

/// Notices when the user scrolls away from the bottom of the conversation
/// (macOS 15+; on 14 the list always follows the newest text). Only the user
/// scrolling up stops following: content growing below (a reply streaming
/// in) moves the end away too, and must not count as leaving it.
private struct BottomFollowingTracker: ViewModifier {
    @Binding var isFollowingBottom: Bool
    /// Within this distance of the end still counts as "at the bottom".
    private static let bottomSlack: CGFloat = 60

    private struct ScrollPlace: Equatable {
        let offsetY: CGFloat
        let isNearBottom: Bool
    }

    func body(content: Content) -> some View {
        if #available(macOS 15.0, *) {
            content.onScrollGeometryChange(for: ScrollPlace.self) { scrollGeometry in
                ScrollPlace(
                    offsetY: scrollGeometry.contentOffset.y,
                    isNearBottom: scrollGeometry.contentOffset.y + scrollGeometry.containerSize.height
                        >= scrollGeometry.contentSize.height - Self.bottomSlack
                )
            } action: { previousPlace, newPlace in
                if newPlace.offsetY < previousPlace.offsetY - 2 {
                    isFollowingBottom = newPlace.isNearBottom
                } else if newPlace.isNearBottom {
                    isFollowingBottom = true
                }
            }
        } else {
            content
        }
    }
}

/// A reply's canvas, as a chip: "Canvas 2 · How DNS finds a site". Opens it again.
private struct CanvasChip: View {
    let canvas: CanvasSummary
    let open: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                Image(systemName: canvas.isLive ? "rectangle.dashed" : canvas.background.kind == "screenshot" ? "photo" : "scribble.variable")
                    .font(.system(size: 10, weight: .semibold))
                Text("Canvas \(canvas.number) · \(canvas.title)")
                    .font(CurzorDesign.Typography.meta)
                    .lineLimit(1)
            }
            .foregroundStyle(isHovered ? CurzorDesign.Palette.primaryText : CurzorDesign.Palette.secondaryText)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(Capsule().fill(isHovered ? CurzorDesign.Palette.selectedFill : CurzorDesign.Palette.hoverFill))
            .overlay(Capsule().strokeBorder(CurzorDesign.Palette.hoverRim, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help(canvas.isLive ? "Draw it on your screen again" : "Open this drawing")
        .pointingHandCursorOnHover()
    }
}
