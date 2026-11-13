//
//  IslandCases.swift
//  cognify-ui-snapshots
//
//  Snapshot cases for the notch island (Cognify Phase 1, "ink and living
//  light"): each state (rest, listening, thinking, speaking, problem, done)
//  in the mini island and in the compact island, hanging from a mock
//  MacBook menu bar and notch over a mock desktop, so the glow is judged
//  over a real-looking screen.
//
//  Built from the island's pure pieces (IslandSurface, MiniIslandWings,
//  IslandHeaderRow, IslandStatusGlyph, IslandStatusGlow, ChatRowView) and
//  IslandLayout's sizes, with plain sample values: no coordinator, no bridge,
//  no microphone. The voice levels are a VoiceLevelMeter of the case's own,
//  not the app's shared one. Animated parts are drawn at a fixed moment.
//
//  Not drawn offscreen (README.md): the compact footer's Liquid Glass
//  controls (flat stand-ins here, labelled), the chat list's ScrollView (its
//  rows are drawn without it), the shake (a 0.42 s motion; the PNG is its
//  first frame, at rest) and the hover and open/close springs.
//

import SwiftUI

func islandSnapshotCases() -> [UISnapshotCase] {
    let miniStates: [(name: String, status: IslandStatus, showsGuide: Bool)] = [
        ("rest", .rest, false),
        ("rest-with-guide", .rest, true),
        ("listening", .listening, false),
        ("thinking", .thinking, false),
        ("speaking", .speaking, false),
        ("problem", .problem(IslandSnapshotSamples.problem), false),
        ("done", .done, false),
    ]
    let compactStates: [(name: String, status: IslandStatus)] = [
        ("rest", .rest),
        ("listening", .listening),
        ("thinking", .thinking),
        ("speaking", .speaking),
        ("problem", .problem(IslandSnapshotSamples.problem)),
        ("done", .done),
    ]

    // Each includes the 26 pt caption strip under the screen.
    let miniSceneSize = CGSize(width: 720, height: 196)
    let compactSceneSize = CGSize(width: 720, height: 426)
    let miniCases = miniStates.map { miniState in
        UISnapshotCase("island-mini-\(miniState.name)", size: miniSceneSize) {
            IslandSnapshotScene(size: miniSceneSize, caption: "Mini island, \(miniState.name.replacingOccurrences(of: "-", with: " ")) · sample values") {
                MiniIslandSnapshot(status: miniState.status, showsGuide: miniState.showsGuide)
            }
        }
    }
    let compactCases = compactStates.map { compactState in
        UISnapshotCase("island-compact-\(compactState.name)", size: compactSceneSize) {
            IslandSnapshotScene(size: compactSceneSize, caption: "Compact island, \(compactState.name) · sample values · footer controls are Liquid Glass in the app (flat stand-ins here)") {
                CompactIslandSnapshot(status: compactState.status)
            }
        }
    }
    return miniCases + compactCases
}

// MARK: - Sample Values

/// Made-up values for the pictures (never shown in the app).
private enum IslandSnapshotSamples {
    /// The mock menu bar's notch (SnapshotMockMenuBar): 187 × 32 pt.
    static let notchGeometry = IslandScreenGeometry(
        hasNotch: true,
        notchWidth: CognifyDesign.Metrics.fallbackNotchWidth,
        menuBarHeight: CognifyDesign.Metrics.fallbackMenuBarHeight
    )
    /// The moment the glow, bars and dots are drawn at.
    static let fixedTime: TimeInterval = 1.15

    /// A level meter of the case's own (not VoiceLevelMeter.shared), so a
    /// snapshot never touches the app's live levels.
    static func voiceLevels() -> VoiceLevelMeter {
        let voiceLevels = VoiceLevelMeter()
        voiceLevels.microphoneInputLevel = 0.62
        voiceLevels.speechOutputLevel = 0.7
        return voiceLevels
    }

    static let problem = IslandProblem(title: "Didn't catch that", detail: "Didn't catch that. Hold fn and try again.")

    static let chats: [CompanionChatSummary] = [
        chat("sample-1", title: "Quadratic equations", preview: "The discriminant tells you how many roots there are.", role: "assistant", at: "2026-11-10T09:42:00Z", readAt: "2026-11-10T09:43:00Z"),
        chat("sample-2", title: "Week 3 lab report", preview: "Can you check my conclusion paragraph?", role: "user", at: "2026-11-09T18:05:00Z", readAt: "2026-11-09T18:05:00Z"),
        chat("sample-3", title: "DNS resolution", preview: "Your resolver asks the root server first, then .com.", role: "assistant", at: "2026-11-08T14:20:00Z", readAt: "2026-11-08T10:00:00Z"),
    ]

    static let guide = QuickStepGuide(
        id: "sample-guide",
        title: "Export the video",
        createdAt: "2026-11-10T09:00:00Z",
        updatedAt: "2026-11-10T09:05:00Z",
        steps: [
            step("s1", "Open the Deliver page", done: true),
            step("s2", "Pick the YouTube preset", done: false),
            step("s3", "Set the file name", done: false),
            step("s4", "Click Add to Render Queue", done: false),
            step("s5", "Click Render All", done: false),
        ]
    )

    private static func chat(_ sessionID: String, title: String, preview: String, role: String, at timestamp: String, readAt: String) -> CompanionChatSummary {
        CompanionChatSummary(
            sessionId: sessionID,
            displayTitle: title,
            folderPath: "/nonexistent/\(sessionID)",
            createdAt: timestamp,
            updatedAt: timestamp,
            previewText: preview,
            lastMessageRole: role,
            lastMessageAt: timestamp,
            lastReadAt: readAt,
            latestScreenshotPath: nil,
            projectId: nil
        )
    }

    private static func step(_ stepID: String, _ text: String, done: Bool) -> GuideStep {
        GuideStep(id: stepID, text: text, target: nil, done: done, changedBy: "claude", changedAt: "2026-11-10T09:00:00Z")
    }
}

// MARK: - Scene

/// The top middle of the mock MacBook screen (desktop, menu bar, notch),
/// with the island hanging from the notch, and a caption on an opaque strip
/// along the bottom (over the mock's text and windows it was hard to read).
private struct IslandSnapshotScene<Island: View>: View {
    let size: CGSize
    let caption: String
    @ViewBuilder let island: () -> Island

    /// A computed property: a generic type can't hold a static stored one.
    private static var captionStripHeight: CGFloat { 26 }

    var body: some View {
        VStack(spacing: 0) {
            screen(height: size.height - Self.captionStripHeight)
            Text(caption)
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .lineLimit(1)
                .padding(.horizontal, 10)
                .frame(width: size.width, height: Self.captionStripHeight, alignment: .leading)
                .background(CognifyDesign.Palette.windowBackground)
                .overlay(alignment: .top) {
                    Rectangle().fill(CognifyDesign.Palette.hairline).frame(height: 1)
                }
        }
        .frame(width: size.width, height: size.height)
    }

    private func screen(height: CGFloat) -> some View {
        // A fixed frame smaller than the 1512 pt desktop, aligned to the top:
        // the desktop's top middle shows, and the notch and the island sit on
        // the scene's centre line, as on screen. (A flexible frame grew to
        // the desktop's size and showed its middle instead.)
        ZStack(alignment: .top) {
            SnapshotMockDesktop()
            SnapshotMockMenuBar()
            island()
            // The camera housing is hardware: it hides whatever the island
            // draws under it, so it goes on top here too. Anything of the
            // island's that runs under the notch shows up as cut off.
            UnevenRoundedRectangle(bottomLeadingRadius: 10, bottomTrailingRadius: 10, style: .continuous)
                .fill(Color.black)
                .frame(width: CognifyDesign.Metrics.fallbackNotchWidth, height: CognifyDesign.Metrics.fallbackMenuBarHeight)
        }
        .frame(width: size.width, height: height, alignment: .top)
        .clipped()
    }
}

// MARK: - Mini

/// The mini island as the app draws it for `status` (MiniIslandContent's
/// wings, from plain values).
private struct MiniIslandSnapshot: View {
    let status: IslandStatus
    let showsGuide: Bool

    var body: some View {
        let geometry = IslandSnapshotSamples.notchGeometry
        let wingWidth = Self.wingWidth(status: status, showsGuide: showsGuide)
        let islandShape = IslandLayout.islandShape(for: .mini, geometry: geometry)
        let voiceLevels = IslandSnapshotSamples.voiceLevels()
        let fixedTime = IslandSnapshotSamples.fixedTime

        IslandSurface(
            islandShape: islandShape,
            islandSize: IslandLayout.miniIslandSize(geometry: geometry, wingWidth: wingWidth),
            isOpen: false,
            showsRim: wingWidth > 0,
            headerHeight: IslandLayout.headerHeight(for: geometry),
            status: status,
            glow: {
                IslandStatusGlow(status: status, islandShape: islandShape, mergesWithNotch: true, voiceLevelMeter: voiceLevels, fixedTime: fixedTime)
            },
            content: {
                MiniIslandWings(
                    geometry: geometry,
                    headerHeight: IslandLayout.headerHeight(for: geometry),
                    wingWidth: wingWidth,
                    leftWing: {
                        if let problem = status.problem {
                            MiniIslandWingText(text: problem.title)
                        } else if showsGuide, let currentStep = IslandSnapshotSamples.guide.currentStep {
                            MiniIslandWingText(text: currentStep.text)
                        } else {
                            MiniIslandChatLabel(chat: IslandSnapshotSamples.chats[0])
                        }
                    },
                    rightWing: {
                        MiniIslandTrailingWing {
                            if showsGuide {
                                MiniGuideProgress(guide: IslandSnapshotSamples.guide)
                            } else {
                                IslandStatusGlyph(status: status, voiceLevelMeter: voiceLevels, fixedTime: fixedTime, onStopSpeaking: {})
                            }
                        }
                    }
                )
            }
        )
    }

    /// The same widths as CompanionIslandModel.miniWingWidth.
    static func wingWidth(status: IslandStatus, showsGuide: Bool) -> CGFloat {
        switch status {
        case .listening, .thinking, .speaking, .done: CognifyDesign.Metrics.miniIslandActiveWingWidth
        case .problem: CompanionIslandModel.miniProblemWingWidth
        case .rest: showsGuide ? CognifyDesign.Metrics.miniIslandGuideWingWidth : 0
        }
    }
}

// MARK: - Compact

/// The compact island for `status`: the header beside the notch (the part
/// that changes with the state), three chat rows, and the footer.
private struct CompactIslandSnapshot: View {
    let status: IslandStatus

    var body: some View {
        let geometry = IslandSnapshotSamples.notchGeometry
        let chats = IslandSnapshotSamples.chats
        let islandShape = IslandLayout.islandShape(for: .compact, geometry: geometry)
        let voiceLevels = IslandSnapshotSamples.voiceLevels()
        let fixedTime = IslandSnapshotSamples.fixedTime
        let headerHeight = IslandLayout.headerHeight(for: geometry)
        let margin = CognifyDesign.Metrics.islandContentMargin

        IslandSurface(
            islandShape: islandShape,
            islandSize: IslandLayout.compactIslandSize(geometry: geometry, visibleRowCount: chats.count, guideCardBlockHeight: 0),
            isOpen: true,
            showsRim: true,
            headerHeight: headerHeight,
            status: status,
            glow: {
                IslandStatusGlow(status: status, islandShape: islandShape, mergesWithNotch: true, voiceLevelMeter: voiceLevels, fixedTime: fixedTime)
            },
            content: {
                VStack(spacing: 0) {
                    IslandHeaderRow(
                        status: status,
                        headerHeight: headerHeight,
                        voiceLevelMeter: voiceLevels,
                        leadingMaximumWidth: IslandLayout.headerLeadingMaximumWidth(
                            contentWidth: CognifyDesign.Metrics.compactIslandWidth,
                            geometry: geometry,
                            horizontalPadding: IslandHeaderRow<EmptyView, EmptyView>.horizontalPadding
                        ),
                        fixedTime: fixedTime,
                        onStopSpeaking: {},
                        restingDetail: { EmptyView() },
                        controls: { IslandHeaderIconButton(systemImageName: "gearshape", helpText: "Settings") {} }
                    )
                    // In the app these are in a ScrollView, which ImageRenderer doesn't draw.
                    VStack(spacing: 0) {
                        ForEach(chats) { chat in
                            ChatRowView(chat: chat, density: .island, isSelected: chat.sessionId == chats[0].sessionId, onSelect: {})
                        }
                    }
                    .padding(.horizontal, margin)
                    .padding(.vertical, 4)
                    .frame(height: CGFloat(chats.count) * CognifyDesign.Metrics.islandRowHeight + 8, alignment: .top)
                    footerStandIn
                }
                .frame(width: CognifyDesign.Metrics.compactIslandWidth)
            }
        )
    }

    /// New chat and expand are Liquid Glass in the app, which draws nothing
    /// offscreen: flat capsules stand in for them, so the layout reads.
    private var footerStandIn: some View {
        HStack(spacing: 8) {
            Label("New chat", systemImage: "plus")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .padding(.horizontal, 12)
                .frame(height: CognifyDesign.Metrics.controlHeight)
                .background(Capsule().fill(CognifyDesign.Palette.hoverFill))
                .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
            Spacer(minLength: 8)
            Image(systemName: "arrow.up.left.and.arrow.down.right")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .frame(width: CognifyDesign.Metrics.circleButtonDiameter, height: CognifyDesign.Metrics.circleButtonDiameter)
                .background(Circle().fill(CognifyDesign.Palette.hoverFill))
                .overlay(Circle().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
        }
        .padding(.horizontal, CognifyDesign.Metrics.islandContentMargin + 6)
        .frame(height: CognifyDesign.Metrics.compactFooterHeight)
    }
}
