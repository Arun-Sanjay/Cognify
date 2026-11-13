//
//  CompanionIslandView.swift
//  Cognify
//
//  What the island draws, in the Pro Black style (see DesignSystem.swift):
//  an opaque black shape that grows out of the notch, with a rim-lit edge
//  when open or active. Each presentation's content is laid out at its final
//  size and revealed by the growing outline, sharpening from a blur, so
//  nothing reflows mid-animation.
//
//  Phase 6: the compact footer shows a lesson being prepared ("Preparing …
//  3/7"; a click opens its project in the window), and the expanded island
//  shows the chat's project by its name and, while the chat plays a lesson,
//  the lesson controls under its title.
//

import AppKit
import SwiftUI

struct CompanionIslandRootView: View {
    @ObservedObject var islandModel: CompanionIslandModel
    @ObservedObject var companionCoordinator: CompanionCoordinator

    var body: some View {
        let islandSize = islandModel.islandSize
        let islandShape = islandModel.islandShape
        let isOpen = islandModel.presentation != .mini
        let showsRim = isOpen || islandModel.miniWingWidth > 0

        VStack(spacing: 0) {
            Spacer().frame(height: islandModel.topOffset)
            ZStack(alignment: .top) {
                IslandBackground(
                    isOpen: isOpen,
                    headerHeight: islandModel.headerHeight,
                    mergesWithNotch: islandModel.geometry.hasNotch,
                    islandShape: islandShape
                )
                presentationContent
                    // The body is see-through, so text and icons carry a faint
                    // dark halo to stay readable over the wallpaper's bright tubes.
                    .shadow(color: .black.opacity(isOpen ? 0.35 : 0), radius: 2)
            }
            .frame(width: islandSize.width, height: islandSize.height, alignment: .top)
            .clipShape(islandShape)
            .contentShape(islandShape)
            // The wallpaper's rim light, as Apple's Dynamic Island "key line".
            .overlay(
                islandShape
                    .stroke(RimLightGradient.vertical(intensity: isOpen ? 1 : 0.7), lineWidth: CognifyDesign.Metrics.rimLineWidth)
                    .opacity(showsRim ? 1 : 0)
            )
            .background(alignment: .bottom) {
                VoiceEdgeGlow(companionCoordinator: companionCoordinator, islandWidth: islandSize.width)
                    .opacity(isOpen ? 0 : 1)
            }
            .shadow(color: .black.opacity(isOpen ? 0.55 : 0), radius: 22, y: 12)
            .opacity(islandModel.isIslandDrawn ? 1 : 0)
            .animation(CognifyDesign.Motion.wingResize, value: companionCoordinator.activityState)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .environment(\.colorScheme, .dark)
        // A citation in the island (a reply's chip, a guide answer's link) opens from the chat's project.
        .opensMaterialCitations { [companionCoordinator] citation in
            companionCoordinator.projectsSession.openCitation(citation, inProject: companionCoordinator.activeChatSummary?.projectId)
        }
    }

    @ViewBuilder
    private var presentationContent: some View {
        switch islandModel.presentation {
        case .mini:
            MiniIslandContent(islandModel: islandModel, companionCoordinator: companionCoordinator)
                .transition(.islandContent)
        case .compact:
            CompactIslandContent(islandModel: islandModel, companionCoordinator: companionCoordinator)
                .transition(.islandContent)
        case .expanded:
            ExpandedIslandContent(islandModel: islandModel, companionCoordinator: companionCoordinator)
                .transition(.islandContent)
        case .guideReveal:
            GuideRevealIslandContent(islandModel: islandModel, companionCoordinator: companionCoordinator)
                .transition(.islandContent)
        }
    }
}

// MARK: - Background

/// Solid black where the island merges with the notch and menu bar, fading
/// into black Liquid Glass for the open body. Mini stays solid (it is the notch).
private struct IslandBackground: View {
    let isOpen: Bool
    let headerHeight: CGFloat
    let mergesWithNotch: Bool
    let islandShape: IslandShape

    var body: some View {
        ZStack(alignment: .top) {
            if isOpen {
                // Glass first, then a black layer over it: with the black under
                // the glass, the glass's own lightening won and it read white.
                blackGlass
                CognifyDesign.Palette.notchBlack.opacity(CognifyDesign.Palette.islandBodyOpacity)
                if mergesWithNotch {
                    // Opaque beside the notch, easing into the translucent body.
                    LinearGradient(
                        stops: [
                            .init(color: CognifyDesign.Palette.notchBlack, location: 0),
                            .init(color: CognifyDesign.Palette.notchBlack, location: 0.6),
                            .init(color: CognifyDesign.Palette.notchBlack.opacity(0), location: 1),
                        ],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                    .frame(height: headerHeight + 28)
                }
            } else {
                CognifyDesign.Palette.notchBlack
            }
        }
    }

    /// Black Liquid Glass (the user's choice after trying clear and
    /// transparent): Apple's glass tinted black under a translucent black layer,
    /// so it keeps glass highlights and edge shine but reads as black.
    /// (Untinted glass rendered flat gray in this panel: it only refracts
    /// content inside our own window, which is empty.)
    private var blackGlass: some View {
        Color.clear
            .glassEffect(.regular.tint(CognifyDesign.Palette.notchBlack.opacity(CognifyDesign.Palette.islandGlassTintOpacity)), in: islandShape)
    }
}

// MARK: - Mini

/// Idle: exactly the notch, invisible. While voice is active, wings grow on
/// both sides: the chat on the left, the voice state on the right. Nothing is
/// drawn under the notch itself (the camera is there).
private struct MiniIslandContent: View {
    @ObservedObject var islandModel: CompanionIslandModel
    @ObservedObject var companionCoordinator: CompanionCoordinator

    var body: some View {
        let geometry = islandModel.geometry
        let wingWidth = islandModel.miniWingWidth
        let flareWidth = geometry.hasNotch ? CognifyDesign.Metrics.islandTopFlareRadius : 0

        HStack(spacing: 0) {
            Spacer().frame(width: flareWidth)
            leftWing
                .frame(width: wingWidth, height: islandModel.headerHeight)
                .clipped()
            Spacer().frame(width: geometry.hasNotch ? geometry.notchWidth : 24)
            rightWing
                .frame(width: wingWidth, height: islandModel.headerHeight)
                .clipped()
            Spacer().frame(width: flareWidth)
        }
        .frame(height: islandModel.headerHeight)
        .opacity(wingWidth > 0 ? 1 : 0)
        .contentShape(Rectangle())
        .onTapGesture { islandModel.openCompactPinned() }
    }

    @ViewBuilder
    private var leftWing: some View {
        if islandModel.showsGuideInMiniWings, let currentStep = companionCoordinator.activeChatGuide?.currentStep {
            // The step the user is on, so it reads at a glance from any app.
            Text(currentStep.text)
                .font(CognifyDesign.Typography.islandLabel)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(1)
                .truncationMode(.tail)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, 12)
                .padding(.trailing, 6)
                .id(currentStep.id)
                .transition(.opacity)
        } else if let activeChat = companionCoordinator.activeChatSummary {
            HStack(spacing: 7) {
                ChatAvatarView(chat: activeChat, diameter: 20)
                Text(activeChat.displayTitle)
                    .font(CognifyDesign.Typography.islandLabel)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Spacer(minLength: 0)
            }
            .padding(.leading, 10)
        }
    }

    private var rightWing: some View {
        HStack(spacing: 7) {
            Spacer(minLength: 0)
            switch companionCoordinator.activityState {
            case .idle:
                if let guide = companionCoordinator.activeChatGuide, guide.currentStep != nil {
                    MiniGuideProgress(guide: guide)
                }
            case .listening:
                VoiceBars(mode: .microphone)
            case .transcribing, .thinking:
                VoiceBars(mode: .thinking)
            case .speaking:
                // Tap to stop, like the hotkey.
                Button(action: { companionCoordinator.cancelActiveReplyIfAny() }) {
                    HStack(spacing: 6) {
                        VoiceBars(mode: .speechOutput)
                        Image(systemName: "stop.fill")
                            .font(.system(size: 8, weight: .bold))
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Stop speaking")
            }
        }
        .padding(.trailing, 12)
    }
}

/// Five silver bars. Listening and speaking follow the real level (the
/// microphone, or the voice as it plays); thinking is a slow shimmer moving
/// across the bars.
struct VoiceBars: View {
    enum Mode: Equatable {
        case level(Float)
        /// The live microphone level (VoiceLevelMeter).
        case microphone
        /// The live level of the voice as it plays (VoiceLevelMeter).
        case speechOutput
        case thinking
    }

    let mode: Mode
    @ObservedObject private var voiceLevelMeter = VoiceLevelMeter.shared

    /// `mode` with the live levels filled in.
    private var resolvedMode: Mode {
        switch mode {
        case .microphone: .level(voiceLevelMeter.microphoneInputLevel)
        case .speechOutput: .level(voiceLevelMeter.speechOutputLevel)
        case .level, .thinking: mode
        }
    }
    private static let barShape: [CGFloat] = [0.55, 0.85, 1.0, 0.8, 0.5]
    private static let maximumBarHeight: CGFloat = 14

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { timelineContext in
            let time = timelineContext.date.timeIntervalSinceReferenceDate
            HStack(spacing: 2.5) {
                ForEach(0..<Self.barShape.count, id: \.self) { barIndex in
                    Capsule()
                        .fill(CognifyDesign.Palette.silver.opacity(barOpacity(barIndex: barIndex, time: time)))
                        .frame(width: 3, height: barHeight(barIndex: barIndex, time: time))
                }
            }
            .frame(height: Self.maximumBarHeight)
        }
        .animation(.easeOut(duration: 0.09), value: resolvedMode)
    }

    private func barHeight(barIndex: Int, time: TimeInterval) -> CGFloat {
        switch resolvedMode {
        case .level(let level):
            // A little life even at the same level, so the bars never look frozen.
            let flutter = 0.85 + 0.15 * sin(time * 9 + Double(barIndex) * 1.3)
            let height = Self.maximumBarHeight * Self.barShape[barIndex] * CGFloat(level) * CGFloat(flutter)
            return max(3, height)
        case .thinking:
            return 4 + 3 * CGFloat((sin(time * 4 - Double(barIndex) * 0.8) + 1) / 2)
        case .microphone, .speechOutput:
            return 3 // resolvedMode never holds these
        }
    }

    private func barOpacity(barIndex: Int, time: TimeInterval) -> Double {
        switch resolvedMode {
        case .level, .microphone, .speechOutput:
            return 0.95
        case .thinking:
            // The shimmer: a highlight sweeping left to right.
            return 0.35 + 0.6 * max(0, sin(time * 3 - Double(barIndex) * 0.7))
        }
    }
}

/// While listening or speaking, a soft silver light spills from the island's
/// bottom edge, brighter as the voice gets louder (a quiet nod to Siri's edge light).
private struct VoiceEdgeGlow: View {
    @ObservedObject var companionCoordinator: CompanionCoordinator
    @ObservedObject private var voiceLevelMeter = VoiceLevelMeter.shared
    let islandWidth: CGFloat

    var body: some View {
        let glowLevel: Float = switch companionCoordinator.activityState {
        case .listening: voiceLevelMeter.microphoneInputLevel
        case .speaking: voiceLevelMeter.speechOutputLevel
        case .transcribing, .thinking: 0.25
        case .idle: 0
        }
        Capsule()
            .fill(CognifyDesign.Palette.silver)
            .frame(width: islandWidth * 0.62, height: 6)
            .blur(radius: 9)
            .opacity(companionCoordinator.activityState == .idle ? 0 : 0.10 + 0.35 * Double(glowLevel))
            .offset(y: 4)
            .animation(.easeOut(duration: 0.12), value: glowLevel)
    }
}

// MARK: - Compact

/// Header (beside the notch), the chat list, and the footer, all on black.
private struct CompactIslandContent: View {
    @ObservedObject var islandModel: CompanionIslandModel
    @ObservedObject var companionCoordinator: CompanionCoordinator

    var body: some View {
        let chats = companionCoordinator.chatSummaries
        let visibleRowCount = islandModel.compactVisibleRowCount
        let margin = CognifyDesign.Metrics.islandContentMargin

        VStack(spacing: 0) {
            header
            if let guide = companionCoordinator.activeChatGuide {
                QuickStepGuideCard(companionCoordinator: companionCoordinator, guide: guide, style: .compact, onDetach: islandModel.floatGuide)
                    .frame(height: QuickStepGuideCard.compactHeight(stepCount: guide.steps.count))
                    .padding(.horizontal, margin)
                    .padding(.bottom, CompanionIslandModel.compactGuideCardBottomGap)
            }
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(spacing: 0) {
                    if chats.isEmpty {
                        Text("No chats yet. Hold \(companionCoordinator.pushToTalkKey.nameInText) and talk.")
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .frame(height: CognifyDesign.Metrics.islandRowHeight)
                    }
                    ForEach(chats) { chat in
                        ChatRowView(
                            chat: chat,
                            density: .island,
                            isSelected: islandModel.flashingRowSessionID == chat.sessionId
                                || (chat.sessionId == companionCoordinator.activeChatSessionID && islandModel.flashingRowSessionID == nil),
                            onSelect: { islandModel.selectChatFromList(chat.sessionId) }
                        )
                    }
                }
                .padding(.horizontal, margin)
                .padding(.vertical, 4)
            }
            .frame(height: CGFloat(visibleRowCount) * CognifyDesign.Metrics.islandRowHeight + 8)
            footer
        }
        .frame(width: CognifyDesign.Metrics.compactIslandWidth)
    }

    /// Cognify's mark on the left, settings on the right, either side of the notch.
    private var header: some View {
        HStack(spacing: 8) {
            Image(systemName: "cursorarrow.rays")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.silver)
            if case .failed(let reason) = companionCoordinator.claudeBridgeStatus {
                Label("Claude unavailable", systemImage: "exclamationmark.triangle.fill")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.problem)
                    .lineLimit(1)
                    .help(reason)
            }
            Spacer()
            if companionCoordinator.showsGlobeKeyNotice {
                globeKeyHintButton
            }
            IslandHeaderIconButton(systemImageName: "gearshape", helpText: "Settings") {
                islandModel.collapse()
                islandModel.openSettings()
            }
        }
        .padding(.horizontal, 20)
        .frame(height: islandModel.headerHeight)
        // The island never makes Cognify active, so "Press 🌐 key to" is re-read each time it opens.
        .onAppear { companionCoordinator.refreshGlobeKeySystemAction() }
    }

    /// macOS also acts on fn ("Press 🌐 key to" isn't Do Nothing): a small
    /// "fn" warning beside the notch; clicking it opens Keyboard settings.
    /// (The expanded island and the window say it in full above the composer.)
    private var globeKeyHintButton: some View {
        Button(action: { companionCoordinator.openKeyboardSettingsForGlobeKey() }) {
            Label("fn", systemImage: "exclamationmark.triangle.fill")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.problem)
                .lineLimit(1)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Pressing fn also \(companionCoordinator.globeKeySystemAction.effectOfPressingFn). Click to open Keyboard settings and set “Press 🌐 key to” to Do Nothing.")
        .pointingHandCursorOnHover()
    }

    /// Liquid Glass controls (macOS 26) floating on the black.
    private var footer: some View {
        GlassControlGroup {
            HStack(spacing: 8) {
                Button(action: { Task { await companionCoordinator.createNewChat() } }) {
                    Label("New chat", systemImage: "plus")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .padding(.horizontal, 12)
                        .frame(height: CognifyDesign.Metrics.controlHeight)
                        .glassControl(in: Capsule())
                }
                .buttonStyle(.plain)
                .pointingHandCursorOnHover()

                Spacer(minLength: 8)

                IslandPrepProgressChip(projectsSession: companionCoordinator.projectsSession) { projectID in
                    companionCoordinator.projectsSession.requestProjectPage(projectID)
                    islandModel.openFullApp()
                }

                Spacer(minLength: 8)

                Button(action: { islandModel.expandActiveChat() }) {
                    Image(systemName: "arrow.up.left.and.arrow.down.right")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .frame(width: CognifyDesign.Metrics.circleButtonDiameter, height: CognifyDesign.Metrics.circleButtonDiameter)
                        .glassControl(in: Circle())
                }
                .buttonStyle(.plain)
                .help("Expand")
                .pointingHandCursorOnHover()
            }
        }
        .padding(.horizontal, CognifyDesign.Metrics.islandContentMargin + 6)
        .frame(height: CognifyDesign.Metrics.compactFooterHeight)
    }
}

// MARK: - Guide Reveal

/// A new guide, shown by itself: just the steps, then the countdown bar
/// and Keep. Dragging the guide's header out floats it, like Keep.
private struct GuideRevealIslandContent: View {
    @ObservedObject var islandModel: CompanionIslandModel
    @ObservedObject var companionCoordinator: CompanionCoordinator

    var body: some View {
        let margin = CognifyDesign.Metrics.islandContentMargin
        VStack(spacing: 0) {
            header
            if let guide = companionCoordinator.activeChatGuide {
                QuickStepGuideCard(companionCoordinator: companionCoordinator, guide: guide, style: .reveal, onDetach: islandModel.floatGuide)
                    .frame(height: QuickStepGuideCard.compactHeight(stepCount: guide.steps.count, maximumVisibleSteps: QuickStepGuideCard.revealMaximumVisibleSteps))
                    .padding(.horizontal, margin)
            }
            footer
        }
        .frame(width: CognifyDesign.Metrics.compactIslandWidth)
    }

    /// Cognify's mark beside the notch, and the voice while it reads the steps.
    private var header: some View {
        HStack(spacing: 8) {
            Image(systemName: "cursorarrow.rays")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.silver)
            Spacer()
            switch companionCoordinator.activityState {
            case .idle:
                EmptyView()
            case .listening:
                VoiceBars(mode: .microphone)
            case .transcribing, .thinking:
                VoiceBars(mode: .thinking)
            case .speaking:
                VoiceBars(mode: .speechOutput)
            }
        }
        .padding(.horizontal, 20)
        .frame(height: islandModel.headerHeight)
    }

    private var footer: some View {
        HStack(spacing: 12) {
            GuideRevealCountdownBar(countdown: islandModel.guideRevealCountdown)
            GlassControlGroup {
                Button(action: { islandModel.keepRevealedGuide() }) {
                    Label("Keep", systemImage: "pin.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .padding(.horizontal, 12)
                        .frame(height: CognifyDesign.Metrics.controlHeight)
                        .glassControl(in: Capsule())
                }
                .buttonStyle(.plain)
                .help("Keep the guide on screen (or drag it out)")
                .pointingHandCursorOnHover()
            }
        }
        .padding(.horizontal, CognifyDesign.Metrics.islandContentMargin + 6)
        .frame(height: CompanionIslandModel.guideRevealFooterHeight)
    }
}

/// Fills left to right as the reveal's time runs out; the island folds up when it's full.
private struct GuideRevealCountdownBar: View {
    @ObservedObject var countdown: GuideRevealCountdown

    var body: some View {
        GeometryReader { barGeometry in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.08))
                Capsule()
                    .fill(CognifyDesign.Palette.silver.opacity(0.85))
                    .frame(width: barGeometry.size.width * countdown.progress)
            }
        }
        .frame(height: 4)
        .help("The guide folds away when this fills. Hover to pause.")
    }
}

// MARK: - Expanded

/// The big panel, still hanging from the notch: Cognify's mark and the window
/// controls either side of the notch, the chat list on a graphite card at the
/// left, and the active chat's conversation on the right.
private struct ExpandedIslandContent: View {
    @ObservedObject var islandModel: CompanionIslandModel
    @ObservedObject var companionCoordinator: CompanionCoordinator
    /// Observed directly: a canvas opening or closing redraws the pane.
    @ObservedObject private var canvasSession: CanvasSession
    /// Observed directly: the chat's project name follows the projects as they load and change.
    @ObservedObject private var projectsSession: ProjectsSession

    init(islandModel: CompanionIslandModel, companionCoordinator: CompanionCoordinator) {
        self.islandModel = islandModel
        self.companionCoordinator = companionCoordinator
        _canvasSession = ObservedObject(wrappedValue: companionCoordinator.canvasSession)
        _projectsSession = ObservedObject(wrappedValue: companionCoordinator.projectsSession)
    }

    @State private var searchText = ""
    @FocusState private var isSearchFocused: Bool
    @State private var isComposerFocused = false

    var body: some View {
        let size = CognifyDesign.Metrics.expandedIslandSize
        let margin = CognifyDesign.Metrics.islandContentMargin

        VStack(spacing: 0) {
            header
            HStack(spacing: 0) {
                // The chats on top, the guide card under them (as tall as its
                // steps, at most 260 pt; the chat list scrolls in what's left).
                VStack(spacing: 8) {
                    sidebar
                    if let guide = companionCoordinator.activeChatGuide {
                        QuickStepGuideCard(companionCoordinator: companionCoordinator, guide: guide, style: .sidebar, onDetach: islandModel.floatGuide)
                            .frame(maxHeight: 260)
                    }
                }
                .frame(width: CognifyDesign.Metrics.sidebarWidth)
                .padding(.leading, margin)
                .padding(.top, 4)
                .padding(.bottom, margin)
                conversationPane
            }
        }
        .frame(width: size.width, height: size.height)
        .onAppear { companionCoordinator.conversationViewDidAppear() }
        .onDisappear {
            companionCoordinator.conversationViewDidDisappear()
            islandModel.isTextInputActive = false
        }
        .onChange(of: isSearchFocused) { _, _ in reportTextInputActivity() }
        .onChange(of: isComposerFocused) { _, _ in reportTextInputActivity() }
    }

    /// Typing (in the search field or the composer) keeps the island open when the mouse drifts off.
    private func reportTextInputActivity() {
        islandModel.isTextInputActive = isSearchFocused || isComposerFocused
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 6) {
            Image(systemName: "cursorarrow.rays")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.silver)
            Spacer()
            IslandHeaderIconButton(systemImageName: "gearshape", helpText: "Settings") {
                islandModel.collapse()
                islandModel.openSettings()
            }
            IslandHeaderIconButton(systemImageName: "macwindow", helpText: "Open in a window") {
                islandModel.openFullApp()
            }
            IslandHeaderIconButton(systemImageName: "xmark", helpText: "Close") {
                islandModel.collapse()
            }
        }
        .padding(.horizontal, 20)
        .frame(height: islandModel.headerHeight)
    }

    // MARK: Sidebar

    private var filteredChats: [CompanionChatSummary] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return companionCoordinator.chatSummaries }
        return companionCoordinator.chatSummaries.filter {
            $0.displayTitle.localizedCaseInsensitiveContains(query)
                || ($0.previewText?.localizedCaseInsensitiveContains(query) ?? false)
        }
    }

    private var sidebar: some View {
        let cardShape = RoundedRectangle(cornerRadius: CognifyDesign.Metrics.expandedSidebarCornerRadius, style: .continuous)
        return VStack(spacing: 6) {
            HStack(spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    TextField("Search", text: $searchText)
                        .textFieldStyle(.plain)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .focused($isSearchFocused)
                }
                .padding(.horizontal, 10)
                .frame(height: CognifyDesign.Metrics.controlHeight)
                .background(Capsule().fill(CognifyDesign.Palette.hoverFill))
                .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))

                GlassControlGroup {
                    Button(action: { Task { await companionCoordinator.createNewChat() } }) {
                        Image(systemName: "plus")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                            .frame(width: CognifyDesign.Metrics.circleButtonDiameter, height: CognifyDesign.Metrics.circleButtonDiameter)
                            .glassControl(in: Circle())
                    }
                    .buttonStyle(.plain)
                    .help("New chat")
                    .pointingHandCursorOnHover()
                }
            }
            .padding(.horizontal, 4)
            .padding(.top, 4)

            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(spacing: 0) {
                    ForEach(filteredChats) { chat in
                        ChatRowView(
                            chat: chat,
                            density: .sidebar,
                            isSelected: chat.sessionId == companionCoordinator.activeChatSessionID,
                            onSelect: { Task { await companionCoordinator.openChat(sessionID: chat.sessionId) } }
                        )
                    }
                    if filteredChats.isEmpty {
                        Text(searchText.isEmpty ? "No chats yet" : "No matches")
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .padding(.top, 24)
                    }
                }
            }
        }
        .padding(6)
        .background(cardShape.fill(Color.white.opacity(0.035)))
        .overlay(cardShape.strokeBorder(Color.white.opacity(0.06), lineWidth: 1))
    }

    // MARK: Conversation

    @ViewBuilder
    private var conversationPane: some View {
        if islandModel.expandedPane == .canvas, let canvas = canvasSession.activeCanvas, !canvas.isLive {
            VStack(spacing: 8) {
                paneSwitch
                CanvasPaneView(canvasSession: canvasSession, surfaceKind: .island, isCompact: true)
            }
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, CognifyDesign.Metrics.islandContentMargin)
        } else {
            chatPane
        }
    }

    /// Chat | Canvas, while a canvas is open.
    private var paneSwitch: some View {
        Picker("", selection: $islandModel.expandedPane) {
            Text("Chat").tag(ExpandedIslandPane.chat)
            Text("Canvas").tag(ExpandedIslandPane.canvas)
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .frame(width: 180)
    }

    private var chatPane: some View {
        VStack(spacing: 0) {
            if let canvas = canvasSession.activeCanvas, !canvas.isLive {
                paneSwitch.padding(.top, 6)
            }
            chatTitle
            LessonControlsView(projectsSession: companionCoordinator.projectsSession, style: .island)
                .padding(.horizontal, 24)
                .padding(.bottom, 4)
            ConversationMessageList(companionCoordinator: companionCoordinator, horizontalPadding: 28)
            ConversationComposer(
                companionCoordinator: companionCoordinator,
                draft: $islandModel.expandedDraft,
                onTextInputActiveChange: { isComposerFocused = $0 }
            )
            .padding(.horizontal, 24)
            .padding(.bottom, 4)
        }
    }

    /// The active chat's avatar with its name in a pill underneath (after its project's, for a project chat).
    private var chatTitle: some View {
        VStack(spacing: 5) {
            if let activeChat = companionCoordinator.activeChatSummary {
                ChatAvatarView(chat: activeChat, diameter: 30)
                HStack(spacing: 5) {
                    if let projectName = projectsSession.project(withID: activeChat.projectId)?.name {
                        // The project gives way first when the two don't fit.
                        Text(projectName)
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                            .layoutPriority(-1)
                        Image(systemName: "chevron.right")
                            .font(.system(size: 8, weight: .bold))
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    }
                    Text(activeChat.displayTitle)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                }
                .font(CognifyDesign.Typography.islandLabel)
                .lineLimit(1)
                .padding(.horizontal, 10)
                .padding(.vertical, 3)
                .background(Capsule().fill(CognifyDesign.Palette.hoverFill))
                .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
                .frame(maxWidth: 380)
            }
        }
        .frame(height: 62)
        .padding(.top, 2)
    }
}

struct IslandHeaderIconButton: View {
    let systemImageName: String
    let helpText: String
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImageName)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
                .frame(width: 26, height: 26)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help(helpText)
        .pointingHandCursorOnHover()
    }
}

// MARK: - Quick Step Guide in the mini island

/// Right wing, idle with a guide: the progress ring and which step the user is on ("2/5").
private struct MiniGuideProgress: View {
    let guide: QuickStepGuide

    var body: some View {
        let currentStepNumber = (guide.steps.firstIndex { !$0.done } ?? guide.steps.count - 1) + 1
        HStack(spacing: 6) {
            GuideProgressRing(guide: guide, diameter: 14)
            Text("\(currentStepNumber)/\(guide.steps.count)")
                .font(CognifyDesign.Typography.islandLabel)
                .monospacedDigit()
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
        }
        .help("Step \(currentStepNumber) of \(guide.steps.count): \(guide.title)")
    }
}

// MARK: - Prep in the compact island (Phase 6)

/// A lesson being prepared in the background, in the compact footer:
/// "Preparing TCP congestion control 3/7" with a ring, "Plan ready to
/// check", or "queued". A click opens the project's page in the window.
private struct IslandPrepProgressChip: View {
    @ObservedObject var projectsSession: ProjectsSession
    let onOpenProject: (String) -> Void

    @State private var isHovered = false

    var body: some View {
        if let prepJob = projectsSession.prepJobForIsland {
            Button(action: { onOpenProject(prepJob.projectId) }) {
                HStack(spacing: 7) {
                    progressSymbol(for: prepJob)
                    Text(label(for: prepJob))
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(prepJob.status == .awaitingApproval ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    if prepJob.status == .preparing, prepJob.unitsTotal > 0 {
                        Text("\(prepJob.unitsDone)/\(prepJob.unitsTotal)")
                            .font(CognifyDesign.Typography.meta)
                            .monospacedDigit()
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .fixedSize()
                    }
                }
                .padding(.horizontal, 10)
                .frame(height: 26)
                .background(Capsule().fill(isHovered ? CognifyDesign.Palette.selectedFill : CognifyDesign.Palette.hoverFill))
                .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .onHover { isHovered = $0 }
            .help(helpText(for: prepJob))
            .pointingHandCursorOnHover()
            .transition(.opacity.combined(with: .scale(scale: 0.96)))
        }
    }

    @ViewBuilder
    private func progressSymbol(for prepJob: PrepJob) -> some View {
        switch prepJob.status {
        case .preparing where prepJob.unitsTotal > 0:
            LessonProgressRing(fraction: Double(prepJob.unitsDone) / Double(prepJob.unitsTotal), isFinished: false, diameter: 15)
        case .planning, .preparing:
            ProgressView().controlSize(.small).scaleEffect(0.55).frame(width: 15, height: 15)
        case .awaitingApproval:
            Image(systemName: "checklist")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.silver)
        case .queued, .ready, .failed, .cancelled:
            Image(systemName: "clock")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
        }
    }

    private func label(for prepJob: PrepJob) -> String {
        switch prepJob.status {
        case .planning: "Planning \(prepJob.displayTitle)"
        case .preparing: "Preparing \(prepJob.displayTitle)"
        case .awaitingApproval: "Plan ready: \(prepJob.displayTitle)"
        case .queued: "Queued: \(prepJob.displayTitle)"
        case .ready, .failed, .cancelled: prepJob.displayTitle
        }
    }

    private func helpText(for prepJob: PrepJob) -> String {
        let projectName = projectsSession.project(withID: prepJob.projectId)?.name ?? "its project"
        switch prepJob.status {
        case .awaitingApproval: return "Check the plan in \(projectName), then approve it"
        case .preparing, .planning: return "\(prepJob.currentActivity.isEmpty ? "Preparing" : prepJob.currentActivity) · open \(projectName)"
        default: return "Open \(projectName)"
        }
    }
}
