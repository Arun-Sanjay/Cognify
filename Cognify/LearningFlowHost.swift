//
//  LearningFlowHost.swift
//  Cognify
//
//  Draws LearningController.presentedFlow over the whole full window
//  (FullAppView puts it in an overlay, sidebar included): track setup, the
//  placement test, its "where your foundations break" result, and a review
//  session. Each flow is a thin view that reads the controller into plain
//  values for a pure `…Content` view (what the snapshots draw).
//
//  Leaving a flow: every flow has one button in its top bar that Esc
//  presses. Track setup and the result close ("Not now", "Close"); the
//  placement test pauses (every answer is saved by the bridge as it's sent,
//  and an unsent one is kept in PracticeSessionMemory, so Esc never loses
//  an answer); a review session ends (the reviews done are recorded).
//
//  The shared parts are here too: LearningFlowScaffold (the top bar and the
//  scrolling reading column) and LearningErrorBanner (a failure in plain
//  words, which Practice uses as well).
//

import SwiftUI

struct LearningFlowHost: View {
    let learning: LearningController

    var body: some View {
        ZStack {
            CognifyDesign.Palette.windowBackground
                .ignoresSafeArea()
            flow
        }
        .environment(\.colorScheme, .dark)
        .tint(CognifyDesign.Palette.accent)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
    }

    @ViewBuilder
    private var flow: some View {
        switch learning.presentedFlow {
        case .trackSetup:
            TrackSetupView(learning: learning)
        case .placement:
            PlacementTestView(learning: learning)
        case .placementResult(let placementID):
            PlacementResultScreen(learning: learning, placementID: placementID)
        case .reviewSession:
            ReviewSessionView(learning: learning)
        case nil:
            EmptyView()
        }
    }
}

// MARK: - Scaffold

enum LearningFlowMetrics {
    /// The reading column: wide enough for the result's cards side by side, narrow enough to read.
    static let maximumColumnWidth: CGFloat = 720
    static let horizontalMargin: CGFloat = 32
    static let sectionSpacing: CGFloat = 22
}

/// A flow's frame: a top bar (an overline, the title, the flow's buttons on
/// the right) on the window's ink, a hairline, and the content in a centred
/// column that scrolls. `scrolls: false` lays the column out unscrolled, for
/// snapshots (ImageRenderer draws nothing inside a ScrollView).
struct LearningFlowScaffold<TopBarButtons: View, Content: View>: View {
    let overline: String
    let title: String
    /// Under the title, quieter ("6 answered · saved as you go").
    var subtitle: String?
    var showsSampleBadge = false
    var scrolls = true
    @ViewBuilder let topBarButtons: () -> TopBarButtons
    @ViewBuilder let content: () -> Content

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        VStack(spacing: 0) {
            topBar
            Rectangle()
                .fill(Palette.hairline)
                .frame(height: 1)
            if scrolls {
                ScrollView(.vertical) { column }
                    .scrollContentBackground(.hidden)
            } else {
                // As the scroll view shows it: the top of the column, cut at the window's bottom.
                column
                    .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
                    .clipped()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(Palette.windowBackground)
    }

    private var topBar: some View {
        HStack(alignment: .center, spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    OverlineLabel(overline)
                        .lineLimit(1)
                    if showsSampleBadge { SampleBadge() }
                }
                Text(title)
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(Palette.primaryText)
                    .lineLimit(1)
                    .contentTransition(.numericText())
                    .accessibilityAddTraits(.isHeader)
                if let subtitle {
                    Text(subtitle)
                        .font(CognifyDesign.Typography.meta.weight(.regular))
                        .foregroundStyle(Palette.tertiaryText)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 12)
            topBarButtons()
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity)
        .background(Palette.surface1)
    }

    private var column: some View {
        content()
            .frame(maxWidth: LearningFlowMetrics.maximumColumnWidth, alignment: .leading)
            .padding(.horizontal, LearningFlowMetrics.horizontalMargin)
            .padding(.top, 24)
            .padding(.bottom, 40)
            .frame(maxWidth: .infinity)
    }
}

/// The button Esc presses to leave a flow ("Not now", "Pause", "Done").
struct LearningFlowExitButton: View {
    let title: String
    var systemImageName: String?
    /// VoiceOver's hint, and the tooltip.
    let hint: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            if let systemImageName {
                Label(title, systemImage: systemImageName)
            } else {
                Text(title)
            }
        }
        .buttonStyle(CognifySecondaryCapsuleButtonStyle())
        .keyboardShortcut(.cancelAction)
        .help("\(hint) (Esc)")
        .accessibilityHint(hint)
    }
}

/// A failure in plain words on a soft red wash, with a way to dismiss it
/// (never a full-screen flash).
struct LearningErrorBanner: View {
    let message: String
    var actionTitle: String?
    var action: (() -> Void)?
    let onDismiss: () -> Void

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.wrong)
            Text(message)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            if let actionTitle, let action {
                Button(actionTitle, action: action)
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
            }
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .bold))
                    .frame(width: 20, height: 20)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(CognifyDesign.Palette.secondaryText)
            .pointingHandCursorOnHover()
            .accessibilityLabel("Dismiss")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .meaningBackground(.wrong, in: RoundedRectangle(cornerRadius: 12, style: .continuous), opacity: 0.12)
        .accessibilityElement(children: .contain)
    }
}

/// A card that says what's happening instead of the flow's content: loading,
/// not built yet, nothing to show. A title, a line, and buttons.
struct LearningStatusCard<Buttons: View>: View {
    let systemImageName: String
    let title: String
    var message: String?
    var showsProgress = false
    var fixedTime: TimeInterval?
    @ViewBuilder let buttons: () -> Buttons

    private typealias Palette = CognifyDesign.Palette

    var body: some View {
        CognifyCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    Image(systemName: systemImageName)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Palette.secondaryText)
                        .accessibilityHidden(true)
                    Text(title)
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Palette.primaryText)
                        .fixedSize(horizontal: false, vertical: true)
                    if showsProgress {
                        ThinkingDots(color: Palette.secondaryText, fixedTime: fixedTime)
                            .accessibilityHidden(true)
                    }
                }
                if let message {
                    Text(message)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 8) { buttons() }
            }
        }
        .accessibilityElement(children: .contain)
    }
}

extension LearningStatusCard where Buttons == EmptyView {
    init(systemImageName: String, title: String, message: String? = nil, showsProgress: Bool = false, fixedTime: TimeInterval? = nil) {
        self.init(systemImageName: systemImageName, title: title, message: message, showsProgress: showsProgress, fixedTime: fixedTime) { EmptyView() }
    }
}

extension LearningController {
    /// The last failure, if it happened during one of these activities (each screen shows only its own).
    func errorNotice(during activities: Set<LearningActivity>) -> LearningErrorNotice? {
        guard let lastError, activities.contains(lastError.activity) else { return nil }
        return lastError
    }
}
