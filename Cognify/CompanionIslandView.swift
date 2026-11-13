//
//  CompanionIslandView.swift
//  Cognify
//
//  What the island draws: a solid ink shape that grows out of the notch,
//  with a rim-lit edge when open or active. Each presentation's content is
//  laid out at its final size and revealed by the growing outline,
//  sharpening from a blur, so nothing reflows mid-animation.
//
//  Cognify Phase 1, "ink and living light" (docs/cognify-plan.md §7): the
//  body is solid black, not glass, so it reads over anything, and the
//  island's edge glows with what Cognify is doing (`IslandStatus`):
//  - rest: dim, no glow;
//  - listening: white bars (the microphone) and the Indigo → Violet glow;
//  - thinking (and transcribing): the bars collapse into five dots, and the
//    full spectrum turns round the edge;
//  - speaking: Rose → Amber bars and glow that follow the voice; a click on
//    the bars stops the reply, like the talk key;
//  - problem: a 20% red tint, an icon and a few words, a 6 pt shake, gone
//    after 3 s;
//  - done: a check after a spoken reply, then the wings fold away.
//  Mini shows the state in its wings, the open island beside the notch in
//  its header. The pieces that draw it (`IslandSurface`, `MiniIslandWings`,
//  `IslandHeaderRow`, `IslandStatusGlyph`, `IslandStatusGlow`) take plain
//  values, so tools/ui-snapshots draws every state (Cases/IslandCases.swift).
//
//  Phase 6: the compact footer shows a lesson being prepared ("Preparing …
//  3/7"; a click opens its project in the window), and the expanded island
//  shows the chat's project by its name and, while the chat plays a lesson,
//  the lesson controls under its title.
//
//  Tutor sessions (Cognify Phase 5): in a tutor chat, the expanded island's
//  conversation ends with the tutor's practice card, in its island style.
//  While its answer field has the keyboard the island stays open, and Esc
//  is the field's (MathLive uses it), as with the composer and guide fields.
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
        let status = islandModel.status

        VStack(spacing: 0) {
            Spacer().frame(height: islandModel.topOffset)
            IslandSurface(
                islandShape: islandShape,
                islandSize: islandSize,
                isOpen: isOpen,
                showsRim: isOpen || islandModel.miniWingWidth > 0,
                headerHeight: islandModel.headerHeight,
                status: status,
                glow: {
                    IslandStatusGlow(
                        status: status,
                        islandShape: islandShape,
                        mergesWithNotch: islandModel.geometry.hasNotch,
                        voiceLevelMeter: VoiceLevelMeter.shared
                    )
                },
                content: { presentationContent }
            )
            .opacity(islandModel.isIslandDrawn ? 1 : 0)
            .animation(CognifyDesign.Motion.wingResize, value: companionCoordinator.activityState)
            .animation(CognifyDesign.Motion.wingResize, value: companionCoordinator.islandStatusFlash)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .environment(\.colorScheme, .dark)
        // Violet, the one accent, for the island's controls (its own hosting
        // root, so the window's tint doesn't reach it).
        .tint(CognifyDesign.Palette.accent)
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

// MARK: - Status

/// What the island shows about Cognify (Cognify Phase 1, the spec's island
/// states): the voice turn first, then, for a moment after one, a problem
/// or a check (`CompanionCoordinator.islandStatusFlash`).
enum IslandStatus: Equatable {
    /// Nothing happening: dim, no glow.
    case rest
    /// The talk key is held: white bars (the microphone), the Indigo → Violet glow.
    case listening
    /// Transcribing, or waiting for Claude: five dots, the full spectrum turning.
    case thinking
    /// The reply is being spoken: Rose → Amber bars and glow following the voice; a click stops it.
    case speaking
    /// A voice turn went wrong: a 20% red tint, an icon, a few words, a 6 pt shake (3 s).
    case problem(IslandProblem)
    /// A spoken reply played to its end: a check, then the wings fold away.
    case done

    init(activityState: CompanionActivityState, flash: IslandStatusFlash?) {
        switch activityState {
        case .listening: self = .listening
        case .transcribing, .thinking: self = .thinking
        case .speaking: self = .speaking
        case .idle:
            switch flash {
            case .problem(let problem): self = .problem(problem)
            case .done: self = .done
            case nil: self = .rest
            }
        }
    }

    var problem: IslandProblem? {
        if case .problem(let problem) = self { return problem }
        return nil
    }

    /// The island's glow. A problem and "done" don't glow: the tint and the
    /// check say them, and glow always means something is happening.
    func glowState(speakingLevel: Double) -> GlowState {
        switch self {
        case .listening: .listening
        case .thinking: .thinking
        case .speaking: .speaking(level: speakingLevel)
        case .rest, .problem, .done: .idle
        }
    }
}

// MARK: - Surface

/// The island's body: solid ink (#000000, not glass, so it's legible over
/// any wallpaper or window), the rim light, the glow from `glow`, and for a
/// problem a 20% red tint (the whole mini island, or the open island's band
/// beside the notch) and a 6 pt shake (mini; open, only the header's words
/// shake). Plain values in, so snapshots draw it as the app does.
struct IslandSurface<Glow: View, Content: View>: View {
    let islandShape: IslandShape
    let islandSize: CGSize
    let isOpen: Bool
    /// The rim light: open, or the mini island with its wings out.
    let showsRim: Bool
    let headerHeight: CGFloat
    let status: IslandStatus
    @ViewBuilder let glow: () -> Glow
    @ViewBuilder let content: () -> Content

    /// The spec's error tint: the soft red at 20%.
    static var problemTintColor: Color { CognifyDesign.Palette.wrong.opacity(0.2) }

    var body: some View {
        ZStack(alignment: .top) {
            CognifyDesign.Palette.notchBlack
            problemTint
            content()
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
        .shadow(color: .black.opacity(isOpen ? 0.55 : 0), radius: 22, y: 12)
        // After the shadow, so the glow isn't shaded; it spreads past the
        // outline into the panel's margin.
        .overlay { glow() }
        // Mini shakes as a whole, like the Dynamic Island when Face ID fails;
        // the open island is too big to shake, so its header's words do.
        .shakesOnNewProblem(status.problem?.identifier, isEnabled: !isOpen)
    }

    @ViewBuilder
    private var problemTint: some View {
        if status.problem != nil {
            if isOpen {
                // The band beside the notch, easing into the body below it.
                let fadeHeight: CGFloat = 14
                LinearGradient(
                    stops: [
                        .init(color: Self.problemTintColor, location: 0),
                        .init(color: Self.problemTintColor, location: headerHeight / (headerHeight + fadeHeight)),
                        .init(color: .clear, location: 1),
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
                .frame(height: headerHeight + fadeHeight)
                .transition(.opacity)
            } else {
                Self.problemTintColor
                    .transition(.opacity)
            }
        }
    }
}

/// The island's spectrum glow for its status. It observes the voice levels
/// itself, so only this small view redraws as the voice gets louder and
/// quieter, never the island's content.
struct IslandStatusGlow: View {
    let status: IslandStatus
    let islandShape: IslandShape
    /// On a notch display the island's top edge is the screen's own: no glow
    /// along it (it would break the notch look), fading in down the sides.
    let mergesWithNotch: Bool
    @ObservedObject var voiceLevelMeter: VoiceLevelMeter
    var fixedTime: TimeInterval? = nil
    var reduceMotion: Bool? = nil

    var body: some View {
        // Speaking: the level arrives about 23 times a second; easing each
        // step keeps the glow breathing with the voice instead of flickering.
        let speakingLevel = status == .speaking ? Double(voiceLevelMeter.speechOutputLevel) : 0
        SpectrumGlowBorder(
            shape: islandShape,
            state: status.glowState(speakingLevel: speakingLevel),
            fadesOutTopEdge: mergesWithNotch,
            fixedTime: fixedTime,
            reduceMotion: reduceMotion,
            driftSeed: 11
        )
        .animation(.easeOut(duration: 0.12), value: speakingLevel)
    }
}

// MARK: - Status Glyph

/// The voice's state as one glyph: white bars while listening, five dots
/// while thinking (the bars collapse into them), Rose → Amber bars and a
/// stop symbol while speaking (a click stops the reply, like the talk key),
/// a red triangle for a problem, a Mint check when a reply is done. It
/// observes the levels itself, so only it redraws with every buffer.
struct IslandStatusGlyph: View {
    let status: IslandStatus
    @ObservedObject var voiceLevelMeter: VoiceLevelMeter
    /// Draw this moment instead of running the bars' and dots' timelines (snapshots).
    var fixedTime: TimeInterval? = nil
    let onStopSpeaking: () -> Void

    /// Bars at most this tall: they sit in the band beside the notch.
    static let maximumBarHeight: CGFloat = 14

    var body: some View {
        switch status {
        case .listening, .thinking, .speaking:
            // One Button for all three, so the bars stay the same view as they
            // collapse into the dots and the stop symbol fades in. Only a
            // spoken reply can be stopped: the action checks, because
            // VoiceOver can press a button that pointer hit testing ignores,
            // and stopping while thinking would silently cancel the turn.
            Button(action: { if status == .speaking { onStopSpeaking() } }) {
                HStack(spacing: 6) {
                    VoiceActivityIndicator(
                        state: status.glowState(speakingLevel: Double(voiceLevelMeter.speechOutputLevel)),
                        microphoneLevel: Double(voiceLevelMeter.microphoneInputLevel),
                        maximumBarHeight: Self.maximumBarHeight,
                        fixedTime: fixedTime
                    )
                    if status == .speaking {
                        Image(systemName: "stop.fill")
                            .font(.system(size: 8, weight: .bold))
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                            .transition(.opacity)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // Only a spoken reply can be stopped here. Listening and thinking
            // let the click through (on the mini island it opens the list).
            .allowsHitTesting(status == .speaking)
            .help(status == .speaking ? "Stop speaking" : "")
            .accessibilityLabel(status == .speaking ? "Stop speaking" : (status == .listening ? "Listening" : "Thinking"))
            // Listening and thinking read as a status, not a button.
            .accessibilityRemoveTraits(status == .speaking ? [] : .isButton)
        case .problem(let problem):
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.wrong)
                .help(problem.detail)
                .accessibilityLabel(problem.detail)
        case .done:
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.correct)
                .transition(.scale(scale: 0.6).combined(with: .opacity))
                .accessibilityLabel("Done")
        case .rest:
            EmptyView()
        }
    }
}

// MARK: - Shake

extension View {
    /// A 6 pt shake from side to side when a new problem shows (the spec's
    /// error state). None under Reduce Motion: the tint and the words say it
    /// without moving.
    func shakesOnNewProblem(_ problemIdentifier: UUID?, isEnabled: Bool = true) -> some View {
        modifier(ShakeOnNewProblem(problemIdentifier: problemIdentifier, isEnabled: isEnabled))
    }
}

private struct ShakeOnNewProblem: ViewModifier {
    let problemIdentifier: UUID?
    let isEnabled: Bool

    @State private var shakeCount: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .modifier(IslandShakeEffect(shakeCount: shakeCount))
            // `initial`: a header that appears with its problem shakes as it appears.
            .onChange(of: problemIdentifier, initial: true) { _, newProblemIdentifier in
                guard newProblemIdentifier != nil, isEnabled, !reduceMotion else { return }
                withAnimation(.linear(duration: IslandShakeEffect.duration)) { shakeCount += 1 }
            }
    }
}

/// Three swings that die away, 6 pt to the side at first; at rest at every
/// whole `shakeCount`, so animating it up by one is one shake.
struct IslandShakeEffect: GeometryEffect {
    static let travel: CGFloat = 6
    static let duration: Double = 0.42
    var shakeCount: CGFloat

    var animatableData: CGFloat {
        get { shakeCount }
        set { shakeCount = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        let progress = shakeCount - floor(shakeCount)
        let dyingAway = cos(progress * .pi / 2)
        let offset = Self.travel * sin(progress * .pi * 6) * dyingAway
        return ProjectionTransform(CGAffineTransform(translationX: offset, y: 0))
    }
}

// MARK: - Mini

/// The mini island's two wings either side of the notch. Nothing is drawn
/// under the notch itself (the camera is there). Plain values in: the island
/// and the snapshots fill the wings.
struct MiniIslandWings<LeftWing: View, RightWing: View>: View {
    let geometry: IslandScreenGeometry
    let headerHeight: CGFloat
    let wingWidth: CGFloat
    @ViewBuilder let leftWing: () -> LeftWing
    @ViewBuilder let rightWing: () -> RightWing

    var body: some View {
        let flareWidth = geometry.hasNotch ? CognifyDesign.Metrics.islandTopFlareRadius : 0
        HStack(spacing: 0) {
            Spacer().frame(width: flareWidth)
            leftWing()
                .frame(width: wingWidth, height: headerHeight)
                .clipped()
            Spacer().frame(width: geometry.hasNotch ? geometry.notchWidth : 24)
            rightWing()
                .frame(width: wingWidth, height: headerHeight)
                .clipped()
            Spacer().frame(width: flareWidth)
        }
        .frame(height: headerHeight)
        .opacity(wingWidth > 0 ? 1 : 0)
    }
}

/// Left wing during a voice turn (and its check): the chat it's in.
struct MiniIslandChatLabel: View {
    let chat: CompanionChatSummary

    var body: some View {
        HStack(spacing: 7) {
            ChatAvatarView(chat: chat, diameter: 20)
            Text(chat.displayTitle)
                .font(CognifyDesign.Typography.islandLabel)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(1)
                .truncationMode(.tail)
            Spacer(minLength: 0)
        }
        .padding(.leading, 10)
    }
}

/// Left wing, words on their own: the guide's current step, or a problem's few words.
struct MiniIslandWingText: View {
    let text: String

    var body: some View {
        Text(text)
            .font(CognifyDesign.Typography.islandLabel)
            .foregroundStyle(CognifyDesign.Palette.primaryText)
            .lineLimit(1)
            .truncationMode(.tail)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.leading, 12)
            .padding(.trailing, 6)
    }
}

/// Right wing: whatever sits at the outer edge (the status glyph, the guide's progress).
struct MiniIslandTrailingWing<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        HStack(spacing: 7) {
            Spacer(minLength: 0)
            content()
        }
        .padding(.trailing, 12)
    }
}

/// At rest it is exactly the notch, invisible. While voice is active, wings
/// grow on both sides: the chat on the left, the voice state on the right;
/// for a moment after a voice turn, a problem's words and its icon, or the
/// check. At rest with a guide: the current step and its progress.
private struct MiniIslandContent: View {
    @ObservedObject var islandModel: CompanionIslandModel
    @ObservedObject var companionCoordinator: CompanionCoordinator

    var body: some View {
        MiniIslandWings(
            geometry: islandModel.geometry,
            headerHeight: islandModel.headerHeight,
            wingWidth: islandModel.miniWingWidth,
            leftWing: { leftWing },
            rightWing: { rightWing }
        )
        .contentShape(Rectangle())
        .onTapGesture { islandModel.openCompactPinned() }
    }

    @ViewBuilder
    private var leftWing: some View {
        let status = islandModel.status
        if let problem = status.problem {
            MiniIslandWingText(text: problem.title)
                .help(problem.detail)
                .transition(.opacity)
        } else if islandModel.showsGuideInMiniWings, let currentStep = companionCoordinator.activeChatGuide?.currentStep {
            // The step the user is on, so it reads at a glance from any app.
            MiniIslandWingText(text: currentStep.text)
                .id(currentStep.id)
                .transition(.opacity)
        } else if let activeChat = companionCoordinator.activeChatSummary {
            MiniIslandChatLabel(chat: activeChat)
        }
    }

    private var rightWing: some View {
        MiniIslandTrailingWing {
            if islandModel.showsGuideInMiniWings, let guide = companionCoordinator.activeChatGuide {
                MiniGuideProgress(guide: guide)
            } else {
                IslandStatusGlyph(
                    status: islandModel.status,
                    voiceLevelMeter: VoiceLevelMeter.shared,
                    // A click while it speaks stops it, like the talk key.
                    onStopSpeaking: { companionCoordinator.cancelActiveReplyIfAny() }
                )
            }
        }
    }
}

/// Five silver bars. Listening and speaking follow the real level (the
/// microphone, or the voice as it plays); thinking is a slow shimmer moving
/// across the bars. Since Cognify Phase 1 the island itself uses
/// `IslandStatusGlyph` (the shared AudioLevelBars and ThinkingDots), and so
/// does the guide's mic; these stay only for the composer's talk button.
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

// MARK: - Header (open island)

/// Cognify's mark, beside the notch.
struct CognifyIslandMark: View {
    var body: some View {
        Image(systemName: "cursorarrow.rays")
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(CognifyDesign.Palette.silver)
            .accessibilityLabel("Cognify")
    }
}

/// The band beside the notch at the top of the open island (compact,
/// expanded, the guide reveal). Left of the notch: Cognify's mark with the
/// voice's state beside it (`IslandStatusGlyph`; at rest, `restingDetail`
/// such as "Claude unavailable"), or, for a problem, its few words in the
/// mark's place, with its red triangle on the right before the controls (as
/// in the mini island: words left, glyph right); both shake once. Right of
/// the notch: the presentation's controls.
struct IslandHeaderRow<RestingDetail: View, Controls: View>: View {
    let status: IslandStatus
    let headerHeight: CGFloat
    let voiceLevelMeter: VoiceLevelMeter
    /// How wide the left side may be before the camera: anything longer
    /// truncates rather than going under the notch. Nil without a notch.
    var leadingMaximumWidth: CGFloat? = nil
    var fixedTime: TimeInterval? = nil
    let onStopSpeaking: () -> Void
    @ViewBuilder let restingDetail: () -> RestingDetail
    @ViewBuilder let controls: () -> Controls

    /// The header's side padding (the left side starts this far in).
    static var horizontalPadding: CGFloat { 20 }

    var body: some View {
        HStack(spacing: 8) {
            leadingSide
                .frame(maxWidth: leadingMaximumWidth, alignment: .leading)
            Spacer(minLength: 0)
            if let problem = status.problem {
                statusGlyph
                    .shakesOnNewProblem(problem.identifier)
                    .transition(.opacity)
            }
            controls()
        }
        .padding(.horizontal, Self.horizontalPadding)
        .frame(height: headerHeight)
    }

    @ViewBuilder
    private var leadingSide: some View {
        if let problem = status.problem {
            Text(problem.title)
                .font(CognifyDesign.Typography.islandLabel)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(1)
                .truncationMode(.tail)
                .help(problem.detail)
                .accessibilityLabel(problem.detail)
                .shakesOnNewProblem(problem.identifier)
                .transition(.opacity)
        } else {
            HStack(spacing: 8) {
                CognifyIslandMark()
                if status == .rest {
                    restingDetail()
                } else {
                    statusGlyph
                }
            }
            .transition(.opacity)
        }
    }

    private var statusGlyph: some View {
        IslandStatusGlyph(status: status, voiceLevelMeter: voiceLevelMeter, fixedTime: fixedTime, onStopSpeaking: onStopSpeaking)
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

    /// Cognify's mark and the voice's state on the left, settings on the
    /// right, either side of the notch.
    private var header: some View {
        IslandHeaderRow(
            status: islandModel.status,
            headerHeight: islandModel.headerHeight,
            voiceLevelMeter: VoiceLevelMeter.shared,
            leadingMaximumWidth: islandModel.headerLeadingMaximumWidth(contentWidth: CognifyDesign.Metrics.compactIslandWidth),
            onStopSpeaking: { companionCoordinator.cancelActiveReplyIfAny() },
            restingDetail: {
                if case .failed(let reason) = companionCoordinator.claudeBridgeStatus {
                    Label("Claude unavailable", systemImage: "exclamationmark.triangle.fill")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.problem)
                        .lineLimit(1)
                        .help(reason)
                }
            },
            controls: {
                if companionCoordinator.showsGlobeKeyNotice {
                    globeKeyHintButton
                }
                IslandHeaderIconButton(systemImageName: "gearshape", helpText: "Settings") {
                    islandModel.collapse()
                    islandModel.openSettings()
                }
            }
        )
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
        IslandHeaderRow(
            status: islandModel.status,
            headerHeight: islandModel.headerHeight,
            voiceLevelMeter: VoiceLevelMeter.shared,
            leadingMaximumWidth: islandModel.headerLeadingMaximumWidth(contentWidth: CognifyDesign.Metrics.compactIslandWidth),
            onStopSpeaking: { companionCoordinator.cancelActiveReplyIfAny() },
            restingDetail: { EmptyView() },
            controls: { EmptyView() }
        )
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
    /// The tutor card's answer field has the keyboard.
    @State private var isAnswerFieldFocused = false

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
            islandModel.isMathAnswerFieldFocused = false
        }
        .onChange(of: isSearchFocused) { _, _ in reportTextInputActivity() }
        .onChange(of: isComposerFocused) { _, _ in reportTextInputActivity() }
        .onChange(of: isAnswerFieldFocused) { _, isFocused in
            islandModel.isMathAnswerFieldFocused = isFocused
            reportTextInputActivity()
        }
    }

    /// Typing (in the search field, the composer or a tutor card's answer) keeps the island open when the mouse drifts off.
    private func reportTextInputActivity() {
        islandModel.isTextInputActive = isSearchFocused || isComposerFocused || isAnswerFieldFocused
    }

    // MARK: Header

    private var header: some View {
        IslandHeaderRow(
            status: islandModel.status,
            headerHeight: islandModel.headerHeight,
            voiceLevelMeter: VoiceLevelMeter.shared,
            leadingMaximumWidth: islandModel.headerLeadingMaximumWidth(contentWidth: CognifyDesign.Metrics.expandedIslandSize.width),
            onStopSpeaking: { companionCoordinator.cancelActiveReplyIfAny() },
            restingDetail: { EmptyView() },
            controls: {
                HStack(spacing: 6) {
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
            }
        )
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
            ConversationMessageList(
                companionCoordinator: companionCoordinator,
                horizontalPadding: 28,
                tutorCardStyle: .island,
                onAnswerFieldFocusChange: { isAnswerFieldFocused = $0 }
            )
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
struct MiniGuideProgress: View {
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
        let projectName = projectsSession.project(withID: prepJob.projectId)?.name ?? "its subject"
        switch prepJob.status {
        case .awaitingApproval: return "Check the plan in \(projectName), then approve it"
        case .preparing, .planning: return "\(prepJob.currentActivity.isEmpty ? "Preparing" : prepJob.currentActivity) · open \(projectName)"
        default: return "Open \(projectName)"
        }
    }
}
