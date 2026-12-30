//
//  ConversationView.swift
//  Cognify
//
//  The active chat's conversation, shared by the expanded island and the
//  full app window: the messages, then the composer.
//
//    reply text, full width            ← assistant: no bubble; New York 15/22
//    4:33 PM  ⧉                          in the full window, SF Pro in the island
//                                          meta line, copy on hover
//                          ┌────────┐
//                          │ stop   │ ← user: graphite bubble, tail corner
//                          └───────╯
//    ( 🎙 Hold fn to talk )  ( ⌨ Type… )
//
//  The hints name the talk key chosen in Settings (fn unless it's Right
//  Option). While macOS also acts on fn ("Press 🌐 key to" isn't Do
//  Nothing), a line above the composer says so, with a button to Keyboard
//  settings.
//
//  Both views show the one active chat (the coordinator owns it), so the
//  island and the window never disagree. Each view reports when it's on
//  screen, which is what marks replies as read.
//
//  The reply's typeface comes from the environment (`markdownProseStyle`):
//  the full window sets the tutor's prose, the island leaves SF Pro. While
//  Claude is thinking, five breathing dots and a shimmering "Thinking…"
//  (Cognify Phase 1's thinking look) stand where the reply will appear.
//
//  Phase 6: in a project chat, a reply's citation chips open the cited
//  material at its page; a lesson's narration is marked as the lesson's;
//  in the full window the lesson controls sit above the composer while the
//  chat plays a lesson (the island puts them under the chat's title).
//
//  Tutor sessions (Cognify Phase 5): a tutor session runs in an ordinary
//  chat, and while its problem is open the tutor's practice card sits at
//  the end of the conversation (LearnPracticeCard.swift; the island draws
//  it in its narrower style). Maths in a tutor chat's messages is shown as
//  readable text (√72, x², a/b) until the conversation can draw LaTeX.
//  Every other chat looks exactly as before.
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

    /// How a tutor session's practice card is drawn here (the island's is narrower).
    var tutorCardStyle: TutorPracticeCardStyle = .window
    /// The tutor card's answer field took or lost the keyboard (the island stays open while it has it).
    var onAnswerFieldFocusChange: (Bool) -> Void = { _ in }

    init(
        companionCoordinator: CompanionCoordinator,
        horizontalPadding: CGFloat = 20,
        tutorCardStyle: TutorPracticeCardStyle = .window,
        onAnswerFieldFocusChange: @escaping (Bool) -> Void = { _ in }
    ) {
        self.companionCoordinator = companionCoordinator
        self.horizontalPadding = horizontalPadding
        self.tutorCardStyle = tutorCardStyle
        self.onAnswerFieldFocusChange = onAnswerFieldFocusChange
        _canvasSession = ObservedObject(wrappedValue: companionCoordinator.canvasSession)
        _projectsSession = ObservedObject(wrappedValue: companionCoordinator.projectsSession)
    }

    private static let streamingReplyAnchorID = "streaming-reply"
    private static let bottomAnchorID = "conversation-bottom"
    /// How many of the newest messages are always laid out (see the body).
    private static let recentMessageCount = 24

    private var learning: LearningController { companionCoordinator.learning }

    /// This chat runs a tutor session (LearningController only keeps the active chat's).
    private var isTutorChat: Bool {
        guard let tutor = learning.tutor else { return false }
        return tutor.chatSessionId == companionCoordinator.activeChatSessionID
    }

    /// The tutor session's open problem, while there is one. None once the
    /// student's data is erased: the bridge then answers no-student to the
    /// card's buttons, so the chat stays readable but takes no answers.
    private var tutorCard: TutorPracticeCard? {
        isTutorChat && !learning.isKnownToHaveNoStudent ? learning.tutorCard : nil
    }
    /// False once the user scrolls up to read; streaming text then stops
    /// pulling the list down until they scroll back to the bottom (or send).
    @State private var isFollowingBottom = true
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ScrollViewReader { scrollViewProxy in
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if companionCoordinator.activeChatMessages.isEmpty && !companionCoordinator.isReplyInProgress && !isShowingLiveTranscript {
                        emptyState
                    }

                    let showsMathAsText = isTutorChat
                    let messages = companionCoordinator.activeChatMessages
                    ForEach(messages.dropLast(Self.recentMessageCount)) { chatMessage in
                        messageRow(chatMessage, showsMathAsText: showsMathAsText)
                    }

                    // The end of the chat is laid out whole, not lazily: a lazy
                    // stack guesses the height of what it hasn't drawn, and when
                    // a long streaming reply became a message (or the pane changed
                    // width) the list could be left scrolled past its end, blank.
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(messages.suffix(Self.recentMessageCount)) { chatMessage in
                            messageRow(chatMessage, showsMathAsText: showsMathAsText)
                        }

                        if isShowingLiveTranscript {
                            // What they're saying, as they say it: a ghost of the bubble it becomes.
                            UserMessageBubble(text: companionCoordinator.liveTranscriptText, wasSpoken: true)
                                .opacity(0.5)
                        }

                        if companionCoordinator.isReplyInProgress {
                            Group {
                                if companionCoordinator.streamingReplyText.isEmpty {
                                    ReplyThinkingIndicator()
                                        .padding(.vertical, 4)
                                } else {
                                    AssistantMessageText(text: companionCoordinator.streamingReplyText)
                                }
                            }
                            .id(Self.streamingReplyAnchorID)
                        }

                        // The tutor's open problem, after everything said about it so far.
                        if let tutorCard {
                            TutorPracticeCardContainer(
                                learning: learning,
                                card: tutorCard,
                                style: tutorCardStyle,
                                pushToTalkKeyName: companionCoordinator.pushToTalkKey.nameInText,
                                onAnswerFieldFocusChange: onAnswerFieldFocusChange
                            )
                            .padding(.top, 4)
                            .id("tutor-card-\(tutorCard.itemId)")
                            .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .bottom)))
                        }

                        Color.clear.frame(height: 1).id(Self.bottomAnchorID)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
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
            // A new problem from the tutor always shows.
            .onChange(of: tutorCard?.itemId) { _, newItemID in
                guard newItemID != nil else { return }
                isFollowingBottom = true
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { scrollViewProxy.scrollTo(Self.bottomAnchorID, anchor: .bottom) }
            }
        }
        // A citation chip opens its material, from the chat's project.
        .opensMaterialCitations { [companionCoordinator] citation in
            companionCoordinator.projectsSession.openCitation(citation, inProject: companionCoordinator.activeChatSummary?.projectId)
        }
        // A session carried on away from Learn (in the island, or the chat) is still remembered for Carry on.
        .remembersUnfinishedTutorSession(learning)
    }

    /// "Lesson · Slow start" for a lesson's narration (just "Lesson" until the lesson is loaded); nil otherwise.
    private func lessonUnitLabel(for chatMessage: CompanionChatMessage) -> String? {
        guard let lessonUnitID = chatMessage.lessonUnitId else { return nil }
        guard let unitTitle = projectsSession.activeChatLesson?.units.first(where: { $0.unitID == lessonUnitID })?.title else { return "Lesson" }
        return "Lesson · \(unitTitle)"
    }

    private func messageRow(_ chatMessage: CompanionChatMessage, showsMathAsText: Bool) -> some View {
        ConversationMessageRow(
            chatMessage: chatMessage,
            screenshots: screenshots(for: chatMessage),
            screenshotsFolderPath: companionCoordinator.activeChatScreenshotsFolderPath,
            openScreenshot: companionCoordinator.openScreenshot(number:),
            canvases: (chatMessage.canvasNumbers ?? []).compactMap { canvasSession.canvas(number: $0) },
            openCanvas: { canvasNumber in Task { await canvasSession.openCanvas(number: canvasNumber) } },
            lessonUnitLabel: lessonUnitLabel(for: chatMessage),
            showsMathAsText: showsMathAsText
        )
        .id(chatMessage.id)
    }

    private var isShowingLiveTranscript: Bool {
        let activityState = companionCoordinator.activityState
        return (activityState == .listening || activityState == .transcribing)
            && !companionCoordinator.liveTranscriptText.isEmpty
    }

    private var emptyState: some View {
        VStack(spacing: 6) {
            Text("Nothing here yet")
                .font(CognifyDesign.Typography.rowTitle)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
            Text("Hold \(companionCoordinator.pushToTalkKey.nameInText) and talk, or type below.")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 90)
    }

    private func screenshots(for chatMessage: CompanionChatMessage) -> [StoredScreenshot] {
        (chatMessage.screenshotNumbers ?? []).compactMap { companionCoordinator.activeChatScreenshotsByNumber[$0] }
    }
}

// MARK: - Messages

/// One message: the user's bubble (and its screenshots), or a reply with its
/// lesson label, screenshots, canvas chips and meta line. Plain values in,
/// so tools/ui-snapshots can draw it.
struct ConversationMessageRow: View {
    let chatMessage: CompanionChatMessage
    let screenshots: [StoredScreenshot]
    let screenshotsFolderPath: String?
    let openScreenshot: (Int) -> Void
    /// Canvases this reply drew on: chips that open them again.
    var canvases: [CanvasSummary] = []
    var openCanvas: (Int) -> Void = { _ in }
    /// A lesson's narration: which unit it presented.
    var lessonUnitLabel: String? = nil
    /// A tutor chat: the student's own message shows its maths as readable text (TutorChatText). Replies draw theirs (MarkdownMaths). Copying keeps the original.
    var showsMathAsText = false

    @State private var isHovered = false

    private var shownText: String {
        showsMathAsText ? TutorChatText.readable(chatMessage.text) : chatMessage.text
    }

    var body: some View {
        if chatMessage.isFromUser {
            VStack(alignment: .trailing, spacing: 6) {
                screenshotStrip
                UserMessageBubble(text: shownText, wasSpoken: chatMessage.inputMode == "voice")
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        } else {
            VStack(alignment: .leading, spacing: 6) {
                if let lessonUnitLabel {
                    Label(lessonUnitLabel, systemImage: "graduationcap.fill")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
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
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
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
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            }
            if !chatMessage.text.isEmpty {
                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(chatMessage.text, forType: .string)
                } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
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

/// While a reply hasn't started: five breathing dots and a shimmering
/// "Thinking…" (the spec's thinking look: dots, and a Writing-Tools shimmer
/// for thinking text). Both run timelines only while they're shown.
struct ReplyThinkingIndicator: View {
    var fixedTime: TimeInterval?

    var body: some View {
        HStack(spacing: 9) {
            ThinkingDots(color: CognifyDesign.Palette.secondaryText, fixedTime: fixedTime)
            ShimmerText("Thinking…", font: CognifyDesign.Typography.body, baseColor: CognifyDesign.Palette.tertiaryText, fixedTime: fixedTime)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Thinking")
    }
}

/// A reply: markdown straight on the ink, no bubble.
struct AssistantMessageText: View {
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
        let radius = CognifyDesign.Metrics.messageBubbleCornerRadius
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
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .padding(.bottom, 9)
            }
            Text(MessageMarkdown.renderInline(text))
                .font(CognifyDesign.Typography.messageBody)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 13)
                .padding(.vertical, 8)
                .background(bubbleShape.fill(CognifyDesign.Palette.userBubble))
                .overlay(bubbleShape.strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
        }
    }
}

/// A tutor chat's maths as readable text: $\sqrt{72}$ reads √72, $x^2$ x²,
/// $\frac{a}{b}$ a/b (MathAnswerReadableText), until the conversation draws
/// LaTeX itself. Code (fenced blocks and `inline` spans) is left as written.
enum TutorChatText {
    static func readable(_ markdown: String) -> String {
        guard markdown.contains("$") || markdown.contains("\\(") || markdown.contains("\\[") else { return markdown }
        var result: [String] = []
        var proseLines: [String] = []
        var isInCodeFence = false
        func flushProse() {
            guard !proseLines.isEmpty else { return }
            result.append(readableOutsideInlineCode(proseLines.joined(separator: "\n")))
            proseLines = []
        }
        for line in markdown.components(separatedBy: "\n") {
            let trimmedLine = line.trimmingCharacters(in: .whitespaces)
            let isFenceLine = trimmedLine.hasPrefix("```") || trimmedLine.hasPrefix("~~~")
            if isInCodeFence || isFenceLine {
                flushProse()
                result.append(line)
                if isFenceLine { isInCodeFence.toggle() }
            } else {
                proseLines.append(line)
            }
        }
        flushProse()
        return result.joined(separator: "\n")
    }

    /// Inline code spans (between single backticks) keep their text; an unclosed backtick is prose.
    private static func readableOutsideInlineCode(_ prose: String) -> String {
        let pieces = prose.components(separatedBy: "`")
        return pieces.enumerated().map { pieceIndex, piece in
            let isCode = pieceIndex % 2 == 1 && pieceIndex < pieces.count - 1
            return isCode ? piece : MathAnswerReadableText.readable(fromMarkdownWithMath: piece)
        }
        .joined(separator: "`")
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
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(bridgeStatusMessage.isProblem ? CognifyDesign.Palette.problem : CognifyDesign.Palette.secondaryText)
                    .lineLimit(2)
                    .padding(.leading, 4)
            }
            if let lastErrorMessage = companionCoordinator.lastErrorMessage {
                Text(lastErrorMessage)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.problem)
                    .lineLimit(2)
                    .padding(.leading, 4)
            }
            if companionCoordinator.showsGlobeKeyNotice {
                globeKeyHint
            }
            GlassControlGroup(spacing: 10) {
                HStack(alignment: .bottom, spacing: 10) {
                    talkControl
                    typeField
                    textVoiceToggle
                }
            }
            Text(isListening ? "Release to send" : " ")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                .padding(.leading, 16)
        }
        .animation(CognifyDesign.Motion.islandOpen, value: isTypingMode)
        .animation(.easeOut(duration: 0.15), value: isListening)
        .onChange(of: isFieldFocused) { _, isFocused in onTextInputActiveChange(isFocused) }
        // A message that couldn't go comes back into the field (unless something new is being typed).
        .onChange(of: companionCoordinator.unsentTypedMessage) { _, unsentText in
            guard let unsentText, draftIsEmpty else { return }
            draft = unsentText
            companionCoordinator.unsentTypedMessage = nil
        }
        .onDisappear { onTextInputActiveChange(false) }
        // The island never makes Cognify active, so "Press 🌐 key to" is re-read here too.
        .onAppear { companionCoordinator.refreshGlobeKeySystemAction() }
    }

    /// macOS also acts on fn ("Press 🌐 key to" isn't Do Nothing), so a tap
    /// for the next steps opens the emoji picker too (or switches the input
    /// source, or starts dictation). One line, and the way to fix it.
    private var globeKeyHint: some View {
        HStack(spacing: 8) {
            Label("Pressing fn also \(companionCoordinator.globeKeySystemAction.effectOfPressingFn). Set “Press 🌐 key to” to Do Nothing.", systemImage: "globe")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .lineLimit(2)
            Spacer(minLength: 4)
            Button("Keyboard Settings…") { companionCoordinator.openKeyboardSettingsForGlobeKey() }
                .buttonStyle(.plain)
                .font(CognifyDesign.Typography.meta.weight(.semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .pointingHandCursorOnHover()
        }
        .padding(.leading, 4)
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
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .frame(width: Self.controlHeight, height: Self.controlHeight)
                    .glassControl(in: Circle())
            }
            .buttonStyle(.plain)
            .help("Hold \(companionCoordinator.pushToTalkKey.nameInText) to talk")
        } else {
            HStack(spacing: 9) {
                if isListening {
                    VoiceBars(mode: .microphone)
                    Text("Listening…")
                } else {
                    Image(systemName: "mic.fill")
                        .font(.system(size: 12, weight: .semibold))
                    Text("Hold \(companionCoordinator.pushToTalkKey.nameInText) to talk")
                }
            }
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(CognifyDesign.Palette.primaryText)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity)
            .frame(height: Self.controlHeight)
            .glassControl(in: Capsule())
            .help("Hold \(companionCoordinator.pushToTalkKey.nameInText) anywhere and talk; let go to send")
        }
    }

    // MARK: Text-voice

    /// Text-voice: typed messages are answered like voice ones, short and spoken aloud.
    private var textVoiceToggle: some View {
        let isOn = companionCoordinator.textVoiceModeEnabled
        return Button(action: { companionCoordinator.setTextVoiceModeEnabled(!isOn) }) {
            Image(systemName: "waveform")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(isOn ? CognifyDesign.Palette.textOnAccent : CognifyDesign.Palette.secondaryText)
                .frame(width: Self.controlHeight, height: Self.controlHeight)
                .background(Circle().fill(isOn ? CognifyDesign.Palette.accent : Color.clear))
                .glassControl(in: Circle())
        }
        .buttonStyle(.plain)
        .pointingHandCursorOnHover()
        .help(isOn ? "Text-voice is on: typed messages get spoken replies. Click to turn it off." : "Text-voice: answer typed messages out loud, like a voice conversation")
        .accessibilityLabel("Text-voice")
        .accessibilityValue(isOn ? "On" : "Off")
    }

    // MARK: Type

    private var typeField: some View {
        let fieldShape = RoundedRectangle(cornerRadius: Self.controlHeight / 2, style: .continuous)
        return HStack(alignment: .bottom, spacing: 8) {
            if !isTypingMode {
                Image(systemName: "keyboard")
                    .font(.system(size: 12))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .frame(height: 20)
            }
            TextField("Type…", text: $draft, axis: .vertical)
                .textFieldStyle(.plain)
                .font(CognifyDesign.Typography.messageBody)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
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
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .frame(width: 26, height: 26)
                    .background(Circle().fill(CognifyDesign.Palette.selectedFill))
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
                    .background(Circle().fill(draftIsEmpty ? CognifyDesign.Palette.hoverFill : CognifyDesign.Palette.accent))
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
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .pointingHandCursorOnHover()
        }
        .font(CognifyDesign.Typography.meta)
        .foregroundStyle(CognifyDesign.Palette.secondaryText)
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(Capsule().fill(CognifyDesign.Palette.hoverFill))
        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
    }
}

/// Notices when the user scrolls away from the bottom of the conversation.
/// Only the user scrolling up stops following: content growing below (a
/// reply streaming in) moves the end away too, and must not count as leaving it.
private struct BottomFollowingTracker: ViewModifier {
    @Binding var isFollowingBottom: Bool
    /// Within this distance of the end still counts as "at the bottom".
    private static let bottomSlack: CGFloat = 60

    private struct ScrollPlace: Equatable {
        let offsetY: CGFloat
        let isNearBottom: Bool
    }

    func body(content: Content) -> some View {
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
                    .font(CognifyDesign.Typography.meta)
                    .lineLimit(1)
            }
            .foregroundStyle(isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(Capsule().fill(isHovered ? CognifyDesign.Palette.selectedFill : CognifyDesign.Palette.hoverFill))
            .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help(canvas.isLive ? "Draw it on your screen again" : "Open this drawing")
        .pointingHandCursorOnHover()
    }
}
