//
//  QuickStepGuideView.swift
//  Cognify
//
//  The Quick Step Guide card: the active chat's living list of steps, the
//  same component wherever it shows (like ChatRowView for chats).
//
//    compact     the compact island, above the chats: one line per step, a
//                fixed height (the island's outline is sized from it), five
//                steps visible, scrolled to the current one
//    sidebar     the expanded island, under the chat list: steps wrap
//    inspector   the full window's inspector column: steps wrap, full height
//    reveal      the island's reveal of a new guide (it opens by itself):
//                compact's one-line rows, up to eight visible, no buttons
//                in the header (the island's Keep button and countdown)
//    floating    the floating guide panel (FloatingGuidePanel.swift): steps
//                wrap, as tall as they are up to a limit, then it scrolls
//
//  Asking (where steps wrap: sidebar, inspector, floating): hover a step for
//  its ask button; the field under it takes a typed question, or hold its mic
//  (the talk key, fn, works too while it's open). The answer streams in under
//  the step; a long one (or one with code) says "Answered in the chat".
//  Clicking ask makes the window key so typing goes to the field; it gives
//  focus back when the field closes.
//
//  Editing (also only where steps wrap): double-click a step's text, or
//  right-click for Edit, Add Step Below, Ask and Delete; "Add a step" at the
//  end; drag a step onto another's place to reorder. Steps Claude edits or
//  adds later in the chat glow for a few seconds (a new guide's don't).
//
//  Pointing (every style): hover a step that names a target for 0.3 s and the
//  pointer flies to it on screen; click its text (or its target chip) to
//  point right away, looking harder (GuideStepTargetFinder). Ticking a step
//  points at the next one's target.
//
//  Out of the island: the header's pop-out button, or drag the header out
//  (the panel then follows the mouse until it's released). In the panel,
//  the dock button puts it back.
//
//  The current step (the first one not ticked) is lit; done steps are dimmed
//  and struck through. The circle ticks a step, everywhere at once (the
//  coordinator holds one guide; the bridge saves it and tells Claude).
//  Steps are numbered by position: the user talks about "step 2", and the
//  IDs Claude uses (s1, s2…) never show.
//
//  Look ("ink and living light", Cognify Phase 1): solid ink cards with a
//  1 px hairline (a reading surface, never glass); Violet, the one accent,
//  for the tick circles, the current step's number and the progress ring;
//  the count as an overline; meaning colours where something means
//  something: "All done" and a finished ring in Mint, a step Claude just
//  changed washed in Indigo (information) for a few seconds.
//
//  Code: `QuickStepGuideCard` is the thin wrapper the island, the window and
//  the floating panel use; it reads the coordinator and hands plain values
//  and actions to `QuickStepGuideCardContent`, which draws everything (and
//  which snapshots draw without a coordinator).
//

import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct QuickStepGuideCard: View {
    enum Style {
        case compact
        case sidebar
        case inspector
        case floating
        case reveal
    }

    @ObservedObject var companionCoordinator: CompanionCoordinator
    let guide: QuickStepGuide
    let style: Style
    /// Pops the guide out into the floating panel; `byDragging` when the header was dragged out.
    /// Nil where it can't be popped out (the panel itself).
    var onDetach: ((_ byDragging: Bool) -> Void)? = nil
    /// In the panel: dragging the header moves the panel (it follows the mouse until release).
    var onHeaderDragBegan: (() -> Void)? = nil

    /// The floating panel's step list stops growing here and scrolls.
    static let floatingMaximumStepListHeight: CGFloat = 420

    // Compact sizes, shared with the island's outline (CompanionIslandModel.islandSize).
    static let compactHeaderHeight: CGFloat = 36
    static let compactStepRowHeight: CGFloat = 28
    static let compactMaximumVisibleSteps = 5
    static let revealMaximumVisibleSteps = 8
    static let compactVerticalPadding: CGFloat = 6

    static func compactHeight(stepCount: Int, maximumVisibleSteps: Int = compactMaximumVisibleSteps) -> CGFloat {
        let visibleStepCount = max(1, min(stepCount, maximumVisibleSteps))
        return compactHeaderHeight + CGFloat(visibleStepCount) * compactStepRowHeight + 2 * compactVerticalPadding
    }

    var body: some View {
        QuickStepGuideCardContent(
            guide: guide,
            style: style,
            state: QuickStepGuideCardState(
                isGuideFloating: companionCoordinator.isGuideFloating,
                recentlyChangedStepIDs: companionCoordinator.recentlyChangedGuideStepIDs,
                stepBeingLocatedID: companionCoordinator.guideStepBeingLocatedID,
                questionStepID: companionCoordinator.guideQuestionStepID,
                questionSurface: companionCoordinator.guideQuestionSurface,
                answersByStepID: companionCoordinator.guideStepAnswers
            ),
            actions: coordinatorActions,
            onDetach: onDetach,
            onHeaderDragBegan: onHeaderDragBegan
        ) { stepID, stepNumber in
            GuideAskField(companionCoordinator: companionCoordinator, stepID: stepID, stepNumber: stepNumber)
        }
    }

    /// Every control goes to the coordinator, which holds the one guide.
    private var coordinatorActions: QuickStepGuideCardActions {
        let coordinator = companionCoordinator
        let surface = style
        return QuickStepGuideCardActions(
            dock: { coordinator.dockGuide() },
            close: { coordinator.closeGuide() },
            setStepDone: { stepID, done in coordinator.setGuideStep(stepID, done: done) },
            openQuestion: { stepID in coordinator.openGuideQuestion(stepID: stepID, surface: surface) },
            editStep: { stepID, text in coordinator.editGuideStep(stepID, text: text) },
            addStep: { afterStepID, text in coordinator.addGuideStep(after: afterStepID, text: text) },
            removeStep: { stepID in coordinator.removeGuideStep(stepID) },
            moveStep: { movedStepID, targetStepID in coordinator.moveGuideStep(movedStepID, to: targetStepID) },
            pointAtStep: { stepID, isExplicit in coordinator.pointAtGuideStep(stepID, isExplicit: isExplicit) },
            cancelPointing: { coordinator.cancelGuideStepPointing() },
            openChat: { coordinator.requestOpenChat() },
            dismissAnswer: { stepID in coordinator.dismissGuideStepAnswer(stepID) }
        )
    }
}

/// What the card shows besides the guide itself: the coordinator's live
/// guide state (or a snapshot's sample).
struct QuickStepGuideCardState {
    var isGuideFloating = false
    /// Claude just edited or added these: lit for a few seconds.
    var recentlyChangedStepIDs: Set<String> = []
    /// Its target is being looked for on screen.
    var stepBeingLocatedID: String? = nil
    /// The step whose ask field is open, and the card it was opened from
    /// (the field shows only there).
    var questionStepID: String? = nil
    var questionSurface: QuickStepGuideCard.Style? = nil
    var answersByStepID: [String: GuideStepAnswer] = [:]
}

/// What the card's controls do.
struct QuickStepGuideCardActions {
    var dock: () -> Void
    var close: () -> Void
    var setStepDone: (_ stepID: String, _ done: Bool) -> Void
    var openQuestion: (_ stepID: String) -> Void
    var editStep: (_ stepID: String, _ text: String) -> Void
    /// After this step, or at the end when nil.
    var addStep: (_ afterStepID: String?, _ text: String) -> Void
    var removeStep: (_ stepID: String) -> Void
    var moveStep: (_ movedStepID: String, _ targetStepID: String) -> Void
    /// False after a hover, true for a click.
    var pointAtStep: (_ stepID: String, _ isExplicit: Bool) -> Void
    var cancelPointing: () -> Void
    var openChat: () -> Void
    var dismissAnswer: (_ stepID: String) -> Void

    /// Controls that do nothing (snapshots).
    static let inert = QuickStepGuideCardActions(
        dock: {}, close: {}, setStepDone: { _, _ in }, openQuestion: { _ in }, editStep: { _, _ in },
        addStep: { _, _ in }, removeStep: { _ in }, moveStep: { _, _ in }, pointAtStep: { _, _ in },
        cancelPointing: {}, openChat: {}, dismissAnswer: { _ in }
    )
}

/// The card itself, from plain values: header, steps, and where steps wrap
/// the ask field, answers and in-place editing.
struct QuickStepGuideCardContent<AskField: View>: View {
    typealias Style = QuickStepGuideCard.Style

    let guide: QuickStepGuide
    let style: Style
    let state: QuickStepGuideCardState
    let actions: QuickStepGuideCardActions
    var onDetach: ((_ byDragging: Bool) -> Void)?
    var onHeaderDragBegan: (() -> Void)?
    /// Snapshots only: lists drawn without their scroll views, and steps
    /// without their right-click menu and drag and drop (ImageRenderer
    /// draws nothing inside a ScrollView, and AppKit's menu and drag
    /// support as a "prohibited" box).
    var drawsForSnapshot: Bool
    /// The question field under a step (it needs the coordinator: typing, the mic).
    let askField: (_ stepID: String, _ stepNumber: Int) -> AskField

    @State private var floatingStepListHeight: CGFloat = 0
    @State private var hasDetachedThisDrag = false
    /// The step being edited, or where a new step is being typed.
    @State private var stepDraft: GuideStepDraft?
    /// The step a dragged step is over (it would take this one's place).
    @State private var dropTargetStepID: String?

    private enum GuideStepDraft: Equatable {
        case editing(stepID: String)
        /// After this step, or at the end when nil.
        case adding(afterStepID: String?)
    }

    init(
        guide: QuickStepGuide,
        style: Style,
        state: QuickStepGuideCardState,
        actions: QuickStepGuideCardActions,
        onDetach: ((_ byDragging: Bool) -> Void)? = nil,
        onHeaderDragBegan: (() -> Void)? = nil,
        drawsForSnapshot: Bool = false,
        @ViewBuilder askField: @escaping (_ stepID: String, _ stepNumber: Int) -> AskField
    ) {
        self.guide = guide
        self.style = style
        self.state = state
        self.actions = actions
        self.onDetach = onDetach
        self.onHeaderDragBegan = onHeaderDragBegan
        self.drawsForSnapshot = drawsForSnapshot
        self.askField = askField
    }

    private var isOneLineStyle: Bool { style == .compact || style == .reveal }

    var body: some View {
        let cardShape = RoundedRectangle(cornerRadius: style == .inspector ? 0 : CognifyDesign.Metrics.rowCornerRadius + 2, style: .continuous)
        VStack(alignment: .leading, spacing: 0) {
            header
            switch style {
            case .compact, .reveal:
                compactStepList
            case .sidebar:
                if drawsForSnapshot {
                    wrappingStepList
                } else {
                    // As tall as its steps, up to the frame it's given; then it scrolls.
                    ViewThatFits(in: .vertical) {
                        wrappingStepList
                        ScrollView(.vertical, showsIndicators: false) { wrappingStepList }
                    }
                }
            case .inspector:
                if drawsForSnapshot {
                    wrappingStepList
                } else {
                    ScrollView(.vertical, showsIndicators: false) { wrappingStepList }
                }
            case .floating:
                if drawsForSnapshot {
                    wrappingStepList
                } else {
                    // Measured, so the panel can be exactly as tall as its steps.
                    ScrollView(.vertical, showsIndicators: false) {
                        wrappingStepList
                            .background(GeometryReader { listGeometry in
                                Color.clear.preference(key: GuideStepListHeightKey.self, value: listGeometry.size.height)
                            })
                    }
                    .frame(height: min(max(floatingStepListHeight, 28), QuickStepGuideCard.floatingMaximumStepListHeight))
                    .onPreferenceChange(GuideStepListHeightKey.self) { floatingStepListHeight = $0 }
                }
            }
        }
        .padding(.vertical, isOneLineStyle ? QuickStepGuideCard.compactVerticalPadding : 8)
        .padding(.horizontal, style == .inspector || style == .floating ? 10 : 6)
        .background {
            // In the island, the card is a solid ink panel with a hairline;
            // the window's inspector and the floating panel draw their own.
            if style == .compact || style == .sidebar {
                cardShape.fill(CognifyDesign.Palette.surface1)
                cardShape.strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1)
            }
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 8) {
            GuideProgressRing(guide: guide, diameter: 16)
            // One line where the island's height is fixed; two where steps wrap.
            Text(guide.title)
                .font(CognifyDesign.Typography.islandLabel.weight(.semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(isOneLineStyle ? 1 : 2)
                .truncationMode(.tail)
                .fixedSize(horizontal: false, vertical: !isOneLineStyle)
            Spacer(minLength: 4)
            // An overline (uppercase 11 semibold, +0.06 em); Mint once it's all done.
            Text(guide.isComplete ? "All done" : "\(guide.doneStepCount) of \(guide.steps.count)")
                .font(CognifyDesign.Typography.overline)
                .textCase(.uppercase)
                .tracking(CognifyDesign.Typography.overlineTracking)
                .monospacedDigit()
                .foregroundStyle(guide.isComplete ? CognifyMeaning.correct.color : CognifyDesign.Palette.tertiaryText)
                .contentTransition(.numericText(value: Double(guide.doneStepCount)))
                .animation(CognifyDesign.Motion.numberChange, value: guide.doneStepCount)
            if style == .reveal {
                // No buttons: the island has Keep under the steps.
            } else if style == .floating {
                GuideHeaderButton(systemImageName: "pip.enter", helpText: "Put the guide back in the island", action: actions.dock)
            } else if let onDetach {
                if state.isGuideFloating {
                    GuideHeaderButton(systemImageName: "pip.enter", helpText: "Put the guide back in the island", action: actions.dock)
                } else {
                    GuideHeaderButton(systemImageName: "pip.exit", helpText: "Float the guide over your app (or drag it out)") {
                        onDetach(false)
                    }
                }
            }
            if style != .reveal {
                GuideHeaderButton(systemImageName: "xmark", helpText: "Close the guide (the chat keeps it; ask again to bring steps back)", action: actions.close)
            }
        }
        .padding(.horizontal, 6)
        .padding(.vertical, isOneLineStyle ? 0 : 4)
        .frame(minHeight: isOneLineStyle ? QuickStepGuideCard.compactHeaderHeight : 32, maxHeight: isOneLineStyle ? QuickStepGuideCard.compactHeaderHeight : nil)
        .contentShape(Rectangle())
        // In the panel the header moves the panel; in the island, dragging it out floats it.
        .gesture(dragOutGesture, including: style == .inspector ? .subviews : .all)
    }

    /// Dragging the header out of the island tears the guide off into its panel;
    /// in the panel, dragging the header moves it.
    /// The island closes under the drag; the panel then follows the mouse by
    /// itself, so the drag carries on after this view is gone.
    private var dragOutGesture: some Gesture {
        DragGesture(minimumDistance: 3, coordinateSpace: .global)
            .onChanged { dragValue in
                if style == .floating {
                    guard !hasDetachedThisDrag else { return }
                    hasDetachedThisDrag = true
                    onHeaderDragBegan?()
                    return
                }
                guard let onDetach, style == .compact || style == .sidebar || style == .reveal,
                      !hasDetachedThisDrag, !state.isGuideFloating else { return }
                let dragDistance = hypot(dragValue.translation.width, dragValue.translation.height)
                if dragDistance > 24 {
                    hasDetachedThisDrag = true
                    onDetach(true)
                }
            }
            .onEnded { _ in hasDetachedThisDrag = false }
    }

    // MARK: Steps

    private var maximumVisibleCompactSteps: Int {
        style == .reveal ? QuickStepGuideCard.revealMaximumVisibleSteps : QuickStepGuideCard.compactMaximumVisibleSteps
    }

    private var compactStepListHeight: CGFloat {
        CGFloat(max(1, min(guide.steps.count, maximumVisibleCompactSteps))) * QuickStepGuideCard.compactStepRowHeight
    }

    @ViewBuilder
    private var compactStepList: some View {
        if drawsForSnapshot {
            VStack(spacing: 0) {
                stepRows(wraps: false)
            }
            .frame(height: compactStepListHeight, alignment: .top)
            .clipped()
        } else {
            ScrollViewReader { scrollProxy in
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVStack(spacing: 0) {
                        stepRows(wraps: false)
                    }
                }
                .frame(height: compactStepListHeight)
                .onAppear {
                    if let currentStep = guide.currentStep { scrollProxy.scrollTo(currentStep.id, anchor: .center) }
                }
            }
        }
    }

    private var wrappingStepList: some View {
        VStack(spacing: 2) {
            stepRows(wraps: true)
        }
    }

    @ViewBuilder
    private func stepRows(wraps: Bool) -> some View {
        let currentStepID = guide.currentStep?.id
        if guide.steps.isEmpty {
            Text("No steps yet")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8)
                .frame(height: QuickStepGuideCard.compactStepRowHeight)
        }
        ForEach(Array(guide.steps.enumerated()), id: \.element.id) { stepIndex, step in
            stepContent(step, stepIndex: stepIndex, isCurrent: step.id == currentStepID, wraps: wraps)
        }
        if wraps {
            if stepDraft == .adding(afterStepID: nil) {
                newStepField(after: nil)
            } else {
                GuideAddStepButton { stepDraft = .adding(afterStepID: nil) }
            }
        }
    }

    /// One step: its row, and where steps wrap the field or answer under it.
    private func stepContent(_ step: GuideStep, stepIndex: Int, isCurrent: Bool, wraps: Bool) -> some View {
        VStack(spacing: 4) {
            GuideStepRow(
                step: step,
                stepNumber: stepIndex + 1,
                isCurrent: isCurrent,
                wraps: wraps,
                isRecentlyChanged: state.recentlyChangedStepIDs.contains(step.id),
                isEditing: wraps && stepDraft == .editing(stepID: step.id),
                isDropTarget: dropTargetStepID == step.id,
                isBeingLocated: state.stepBeingLocatedID == step.id,
                onToggleDone: { actions.setStepDone(step.id, !step.done) },
                onAsk: wraps ? { actions.openQuestion(step.id) } : nil,
                onEdit: wraps ? { stepDraft = .editing(stepID: step.id) } : nil,
                onCommitEdit: { editedText in
                    stepDraft = nil
                    actions.editStep(step.id, editedText)
                },
                onCancelEdit: { stepDraft = nil },
                onPoint: { isExplicit in actions.pointAtStep(step.id, isExplicit) },
                onHoverEnded: { actions.cancelPointing() }
            )
            // Asking and editing need room to grow, so only where steps wrap.
            if wraps {
                if stepDraft == .adding(afterStepID: step.id) {
                    newStepField(after: step.id)
                }
                if state.questionStepID == step.id, state.questionSurface == style {
                    askField(step.id, stepIndex + 1)
                        .padding(.leading, 30)
                        .padding(.trailing, 4)
                }
                if let answer = state.answersByStepID[step.id] {
                    GuideStepAnswerView(
                        answer: answer,
                        // Elsewhere the chat is already on screen.
                        showsOpenChat: style == .floating,
                        onOpenChat: actions.openChat,
                        onDismiss: { actions.dismissAnswer(step.id) }
                    )
                    .padding(.leading, 30)
                    .padding(.trailing, 4)
                    .padding(.bottom, 4)
                }
            }
        }
        .id(step.id)
        .modifier(GuideStepEditingActions(
            isEnabled: wraps && !drawsForSnapshot && stepDraft != .editing(stepID: step.id),
            stepID: step.id,
            stepNumber: stepIndex + 1,
            dropTargetStepID: $dropTargetStepID,
            onEdit: { stepDraft = .editing(stepID: step.id) },
            onAddBelow: { stepDraft = .adding(afterStepID: step.id) },
            onAsk: { actions.openQuestion(step.id) },
            onDelete: {
                if stepDraft == .editing(stepID: step.id) { stepDraft = nil }
                actions.removeStep(step.id)
            },
            onDropStep: { droppedStepID in actions.moveStep(droppedStepID, step.id) }
        ))
    }

    private func newStepField(after afterStepID: String?) -> some View {
        GuideStepTextField(
            initialText: "",
            placeholder: "New step",
            onCommit: { newStepText in
                stepDraft = nil
                actions.addStep(afterStepID, newStepText)
            },
            onCancel: { stepDraft = nil }
        )
        .padding(.leading, 30)
        .padding(.trailing, 4)
    }
}

/// "Add a step", at the end of a list where steps wrap.
private struct GuideAddStepButton: View {
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            Label("Add a step", systemImage: "plus")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(isHovered ? CognifyDesign.Palette.secondaryText : CognifyDesign.Palette.tertiaryText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 10)
                .frame(height: 26)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
    }
}

/// A step's text: double-click edits (where editing is offered), a click points at its target.
private struct GuideStepTextTapActions: ViewModifier {
    let onDoubleClick: (() -> Void)?
    let onClick: (() -> Void)?

    func body(content: Content) -> some View {
        switch (onDoubleClick, onClick) {
        case let (onDoubleClick?, onClick?):
            content
                .onTapGesture(count: 2, perform: onDoubleClick)
                .onTapGesture(count: 1, perform: onClick)
        case let (onDoubleClick?, nil):
            content.onTapGesture(count: 2, perform: onDoubleClick)
        case let (nil, onClick?):
            content.onTapGesture(perform: onClick)
        case (nil, nil):
            content
        }
    }
}

/// Right-click menu and drag to reorder, for one step (only where steps wrap).
private struct GuideStepEditingActions: ViewModifier {
    let isEnabled: Bool
    let stepID: String
    let stepNumber: Int
    @Binding var dropTargetStepID: String?
    let onEdit: () -> Void
    let onAddBelow: () -> Void
    let onAsk: () -> Void
    let onDelete: () -> Void
    let onDropStep: (String) -> Void

    func body(content: Content) -> some View {
        if isEnabled {
            content
                .contextMenu {
                    Button("Edit Step", action: onEdit)
                    Button("Add Step Below", action: onAddBelow)
                    Button("Ask About Step \(stepNumber)", action: onAsk)
                    Divider()
                    Button("Delete Step", role: .destructive, action: onDelete)
                }
                .draggable(GuideStepDragItem(stepID: stepID))
                .dropDestination(for: GuideStepDragItem.self) { droppedItems, _ in
                    dropTargetStepID = nil
                    guard let droppedStepID = droppedItems.first?.stepID else { return false }
                    onDropStep(droppedStepID)
                    return true
                } isTargeted: { isTargeted in
                    if isTargeted {
                        dropTargetStepID = stepID
                    } else if dropTargetStepID == stepID {
                        dropTargetStepID = nil
                    }
                }
        } else {
            content
        }
    }
}

/// A step being dragged to a new place: just its ID, in Cognify's own type so
/// it never drops into other apps (or takes text dropped from them).
struct GuideStepDragItem: Codable, Transferable {
    let stepID: String

    static var transferRepresentation: some TransferRepresentation {
        CodableRepresentation(contentType: .cognifyGuideStep)
    }
}

extension UTType {
    static let cognifyGuideStep = UTType(exportedAs: "com.arunsanjay.cognify.guide-step")
}

/// Typing a step's text (editing one, or a new one): Return saves, Esc
/// cancels, clicking away saves. Takes the keyboard while it's open.
private struct GuideStepTextField: View {
    let initialText: String
    let placeholder: String
    let onCommit: (String) -> Void
    let onCancel: () -> Void

    @State private var text = ""
    @State private var hasFinished = false
    @FocusState private var isFocused: Bool

    var body: some View {
        let fieldShape = RoundedRectangle(cornerRadius: 8, style: .continuous)
        TextField(placeholder, text: $text, axis: .vertical)
            .textFieldStyle(.plain)
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(CognifyDesign.Palette.primaryText)
            .lineLimit(1...5)
            .focused($isFocused)
            .onSubmit { finish(saving: true) }
            .onExitCommand { finish(saving: false) }
            .onChange(of: isFocused) { wasFocused, isNowFocused in
                if wasFocused, !isNowFocused { finish(saving: true) }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(fieldShape.fill(CognifyDesign.Palette.surface2))
            // The focus ring is the accent's.
            .overlay(fieldShape.strokeBorder(isFocused ? CognifyDesign.Palette.accent.opacity(0.7) : CognifyDesign.Palette.strongHairline, lineWidth: 1))
            .background(KeyWindowWhilePresent())
            .onAppear {
                text = initialText
                isFocused = true
                // A guide text field is open: the island stays open, Esc is the field's.
                CompanionCoordinator.guideTextFieldDidAppear()
            }
            .onDisappear { CompanionCoordinator.guideTextFieldDidDisappear() }
    }

    private func finish(saving: Bool) {
        guard !hasFinished else { return }
        hasFinished = true
        let trimmedText = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if saving, !trimmedText.isEmpty { onCommit(trimmedText) } else { onCancel() }
    }
}

/// One step: tick circle, number, text (and, where there's room, the control it's about).
private struct GuideStepRow: View {
    let step: GuideStep
    let stepNumber: Int
    let isCurrent: Bool
    /// False in the compact island: one line, fixed height.
    let wraps: Bool
    /// Claude just edited or added it: lit for a few seconds.
    var isRecentlyChanged = false
    /// The text is a field (double-click or Edit Step).
    var isEditing = false
    /// A dragged step is over this one: a line marks where it would go.
    var isDropTarget = false
    /// Its target is being looked for on screen.
    var isBeingLocated = false
    let onToggleDone: () -> Void
    /// Opens the ask field under this step; nil where asking isn't offered.
    let onAsk: (() -> Void)?
    /// Double-click on the text; nil where editing isn't offered.
    var onEdit: (() -> Void)? = nil
    var onCommitEdit: (String) -> Void = { _ in }
    var onCancelEdit: () -> Void = {}
    /// Points at the step's target: false after a hover, true for a click.
    var onPoint: ((_ isExplicit: Bool) -> Void)? = nil
    var onHoverEnded: () -> Void = {}

    @State private var isHovered = false
    @State private var hoverPointTask: Task<Void, Never>?

    /// How long the mouse rests on a step before the pointer goes to its target.
    private static let hoverPointDelayNanoseconds: UInt64 = 300_000_000

    var body: some View {
        let rowShape = RoundedRectangle(cornerRadius: 9, style: .continuous)
        HStack(alignment: wraps ? .firstTextBaseline : .center, spacing: 8) {
            GuideTickButton(isDone: step.done, isCurrent: isCurrent, action: onToggleDone)
                // Sits on the first line's baseline next to wrapping text.
                .alignmentGuide(.firstTextBaseline) { dimensions in dimensions[VerticalAlignment.center] + 4 }
            Text("\(stepNumber)")
                .font(CognifyDesign.Typography.meta)
                .monospacedDigit()
                .foregroundStyle(isCurrent ? CognifyDesign.Palette.accent : CognifyDesign.Palette.tertiaryText)
                .frame(minWidth: 12, alignment: .trailing)
            VStack(alignment: .leading, spacing: 3) {
                if isEditing {
                    GuideStepTextField(initialText: step.text, placeholder: "Step", onCommit: onCommitEdit, onCancel: onCancelEdit)
                } else {
                    Text(step.text)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(textColor)
                        .strikethrough(step.done, color: CognifyDesign.Palette.tertiaryText)
                        .lineLimit(wraps ? nil : 1)
                        .truncationMode(.tail)
                        .fixedSize(horizontal: false, vertical: wraps)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                        .modifier(GuideStepTextTapActions(
                            onDoubleClick: onEdit,
                            onClick: step.target == nil ? nil : { onPoint?(true) }
                        ))
                }
                if wraps, let target = step.target, !step.done {
                    GuideTargetChip(target: target)
                        .onTapGesture { onPoint?(true) }
                        .help("Show me “\(target)” on screen")
                        .pointingHandCursorOnHover()
                }
            }
            if isBeingLocated {
                // Looking on screen is thinking: the design's thinking dots.
                ThinkingDots(color: CognifyDesign.Palette.secondaryText)
                    .frame(width: 28, height: 20)
                    .help("Looking for it on screen…")
            }
            if let onAsk, !isEditing {
                GuideHeaderButton(systemImageName: "questionmark.bubble", helpText: "Ask about step \(stepNumber)", action: onAsk)
                    .opacity(isHovered ? 1 : 0)
                    .alignmentGuide(.firstTextBaseline) { dimensions in dimensions[VerticalAlignment.center] + 4 }
            }
        }
        .onHover { hovering in
            isHovered = hovering
            hoverPointTask?.cancel()
            hoverPointTask = nil
            guard hovering else {
                onHoverEnded()
                return
            }
            // Resting on a step with a target (not a done one) points at it.
            guard step.target != nil, !step.done, !isEditing, let onPoint else { return }
            hoverPointTask = Task { @MainActor in
                try? await Task.sleep(nanoseconds: Self.hoverPointDelayNanoseconds)
                guard !Task.isCancelled else { return }
                onPoint(false)
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, wraps ? 6 : 0)
        .frame(minHeight: wraps ? nil : QuickStepGuideCard.compactStepRowHeight, maxHeight: wraps ? nil : QuickStepGuideCard.compactStepRowHeight)
        .background(rowShape.fill(isCurrent ? CognifyDesign.Palette.hoverFill : Color.clear))
        // Claude's change: an Indigo (information) wash and rim that fade out.
        .overlay(
            rowShape
                .fill(CognifyMeaning.info.tint(opacity: isRecentlyChanged ? 0.14 : 0))
                .overlay(rowShape.strokeBorder(CognifyMeaning.info.color.opacity(isRecentlyChanged ? 0.45 : 0), lineWidth: 1))
                .allowsHitTesting(false)
        )
        .animation(.easeOut(duration: isRecentlyChanged ? 0.25 : 1.2), value: isRecentlyChanged)
        .overlay(alignment: .top) {
            if isDropTarget {
                Capsule()
                    .fill(CognifyDesign.Palette.accent)
                    .frame(height: 2)
                    .offset(y: -2)
                    .allowsHitTesting(false)
            }
        }
        .help(isEditing ? "" : step.text)
    }

    private var textColor: Color {
        if step.done { return CognifyDesign.Palette.tertiaryText }
        return isCurrent ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText
    }
}

/// The tick circle: an outline to do (Violet on the current step), filled
/// Violet with an ink check when done.
private struct GuideTickButton: View {
    let isDone: Bool
    let isCurrent: Bool
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            ZStack {
                if isDone {
                    Circle().fill(CognifyDesign.Palette.accent)
                    Image(systemName: "checkmark")
                        .font(.system(size: 8, weight: .heavy))
                        .foregroundStyle(CognifyDesign.Palette.textOnAccent)
                } else {
                    Circle().strokeBorder(ringColor, lineWidth: 1.3)
                }
            }
            .frame(width: 15, height: 15)
            .contentShape(Circle().inset(by: -4))
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help(isDone ? "Mark as not done" : "Mark as done")
        .accessibilityLabel(isDone ? "Done" : "Not done")
        .accessibilityHint(isDone ? "Marks the step as not done" : "Marks the step as done")
        .pointingHandCursorOnHover()
        .animation(.easeOut(duration: 0.15), value: isDone)
    }

    private var ringColor: Color {
        if isHovered { return CognifyDesign.Palette.accent }
        return isCurrent ? CognifyDesign.Palette.accent.opacity(0.8) : Color.white.opacity(0.3)
    }
}

/// The control a step is about ("Sync"), as Claude named it; step pointing (Phase 3 step 6) looks for it.
private struct GuideTargetChip: View {
    let target: String

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "cursorarrow.rays")
                .font(.system(size: 9, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.accent)
            Text(target)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .lineLimit(1)
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(Capsule().fill(CognifyDesign.Palette.hoverFill))
        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
    }
}

private struct GuideHeaderButton: View {
    let systemImageName: String
    let helpText: String
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImageName)
                .font(.system(size: systemImageName == "xmark" ? 9 : 11, weight: systemImageName == "xmark" ? .bold : .semibold))
                .foregroundStyle(isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.tertiaryText)
                .frame(width: 20, height: 20)
                .background(Circle().fill(isHovered ? CognifyDesign.Palette.hoverFill : Color.clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help(helpText)
        .accessibilityLabel(helpText)
        .pointingHandCursorOnHover()
    }
}

/// Under a step: a typed question (Return sends, Esc closes), or hold the mic to ask out loud.
private struct GuideAskField: View {
    @ObservedObject var companionCoordinator: CompanionCoordinator
    let stepID: String
    let stepNumber: Int

    @State private var questionText = ""
    @State private var isHoldingMic = false
    @FocusState private var isFieldFocused: Bool

    var body: some View {
        let fieldShape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        let isListeningHere = isHoldingMic && companionCoordinator.activityState == .listening
        HStack(spacing: 6) {
            if isListeningHere {
                GuideMicrophoneLevelBars()
                Text(companionCoordinator.liveTranscriptText.isEmpty ? "Listening…" : companionCoordinator.liveTranscriptText)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                TextField("Ask about step \(stepNumber)…", text: $questionText)
                    .textFieldStyle(.plain)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .focused($isFieldFocused)
                    .onSubmit { companionCoordinator.askAboutGuideStep(stepID, question: questionText) }
                    .onExitCommand { companionCoordinator.closeGuideQuestion() }
            }
            micButton
            GuideHeaderButton(systemImageName: "xmark", helpText: "Cancel") {
                companionCoordinator.closeGuideQuestion()
            }
        }
        .padding(.leading, 10)
        .padding(.trailing, 4)
        .frame(minHeight: 30)
        .background(fieldShape.fill(CognifyDesign.Palette.surface2))
        // The accent's focus ring while typing or listening here.
        .overlay(fieldShape.strokeBorder(
            (isFieldFocused || isListeningHere) ? CognifyDesign.Palette.accent.opacity(0.7) : CognifyDesign.Palette.strongHairline,
            lineWidth: 1
        ))
        // The user asked to type: the window takes the keyboard until the field closes.
        .background(KeyWindowWhilePresent())
        .onAppear {
            isFieldFocused = true
            CompanionCoordinator.guideTextFieldDidAppear()
        }
        .onDisappear {
            CompanionCoordinator.guideTextFieldDidDisappear()
            // A hold on the mic that outlives the field (the island closed under
            // it) would never see its gesture end: finish it here.
            if isHoldingMic {
                isHoldingMic = false
                companionCoordinator.endGuideVoiceQuestion()
            }
        }
    }

    /// Hold to talk: the same as holding the talk key (fn), about this step.
    private var micButton: some View {
        Image(systemName: "mic.fill")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(isHoldingMic ? CognifyDesign.Palette.textOnAccent : CognifyDesign.Palette.tertiaryText)
            .frame(width: 22, height: 22)
            .background(Circle().fill(isHoldingMic ? CognifyDesign.Palette.accent : Color.clear))
            .contentShape(Circle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { _ in
                        guard !isHoldingMic else { return }
                        isHoldingMic = true
                        companionCoordinator.beginGuideVoiceQuestion(stepID: stepID)
                    }
                    .onEnded { _ in
                        isHoldingMic = false
                        companionCoordinator.endGuideVoiceQuestion()
                    }
            )
            .help("Hold to ask out loud (or hold \(companionCoordinator.pushToTalkKey.nameInText))")
            .accessibilityLabel("Hold to ask out loud")
            .pointingHandCursorOnHover()
    }
}

/// The microphone's level as the design's bars, observed on its own (like the
/// island's), so the level redraws only the bars, not the whole card.
private struct GuideMicrophoneLevelBars: View {
    @ObservedObject private var voiceLevelMeter = VoiceLevelMeter.shared

    var body: some View {
        AudioLevelBars(level: Double(voiceLevelMeter.microphoneInputLevel), style: .listening, maximumHeight: 14)
    }
}

/// The answer under its step: streamed in, or a note that it went to the chat.
private struct GuideStepAnswerView: View {
    let answer: GuideStepAnswer
    let showsOpenChat: Bool
    let onOpenChat: () -> Void
    let onDismiss: () -> Void

    var body: some View {
        let answerShape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        HStack(alignment: .top, spacing: 6) {
            Group {
                if answer.belongsInChat {
                    HStack(spacing: 6) {
                        Image(systemName: "bubble.left")
                            .font(.system(size: 10, weight: .semibold))
                        Text(answer.isFinished ? "Answered in the chat" : "Answering in the chat…")
                        if showsOpenChat {
                            Button("Open", action: onOpenChat)
                                .buttonStyle(.plain)
                                .foregroundStyle(CognifyDesign.Palette.accent)
                                .pointingHandCursorOnHover()
                        }
                    }
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                } else if answer.text.isEmpty {
                    HStack(spacing: 8) {
                        ThinkingDots(color: CognifyDesign.Palette.secondaryText)
                        Text("Thinking…")
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    }
                    .frame(minHeight: 16)
                } else {
                    Text(Self.inlineMarkdown(answer.text))
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .tint(CognifyDesign.Palette.accent)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if answer.isFinished {
                GuideHeaderButton(systemImageName: "xmark", helpText: "Hide this answer (it stays in the chat)", action: onDismiss)
            }
        }
        .padding(.vertical, 6)
        .padding(.leading, 10)
        .padding(.trailing, 4)
        .background(answerShape.fill(CognifyDesign.Palette.surface2))
        .overlay(answerShape.strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
    }

    /// Bold, italics, code and links; short answers have no blocks.
    private static func inlineMarkdown(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }
}

/// Makes its window key when it appears (so a text field can take typing in
/// a panel that's otherwise never key) and gives the keyboard back when it goes.
private struct KeyWindowWhilePresent: NSViewRepresentable {
    final class KeyRequestView: NSView {
        weak var requestedWindow: NSWindow?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            guard let window, window !== requestedWindow else { return }
            requestedWindow = window
            DispatchQueue.main.async { window.makeKey() }
        }
    }

    func makeNSView(context: Context) -> KeyRequestView { KeyRequestView() }
    func updateNSView(_ nsView: KeyRequestView, context: Context) {}

    static func dismantleNSView(_ nsView: KeyRequestView, coordinator: ()) {
        // Only the panels: the full window stays key as the user's own window.
        guard let window = nsView.requestedWindow, window is NSPanel, window.isKeyWindow else { return }
        window.resignKey()
    }
}

private struct GuideStepListHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// How far through the guide: a Violet arc on a faint track; once every
/// step is done, a full Mint ring with a check (Mint means done right).
struct GuideProgressRing: View {
    let guide: QuickStepGuide
    let diameter: CGFloat

    var body: some View {
        let lineWidth = max(1.8, diameter * 0.14)
        let arcColor = guide.isComplete ? CognifyMeaning.correct.color : CognifyDesign.Palette.accent
        ZStack {
            Circle().stroke(Color.white.opacity(0.12), lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: guide.progressFraction)
                .stroke(arcColor, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
            if guide.isComplete {
                Image(systemName: "checkmark")
                    .font(.system(size: diameter * 0.45, weight: .heavy))
                    .foregroundStyle(arcColor)
            }
        }
        .frame(width: diameter, height: diameter)
        .animation(.easeOut(duration: 0.25), value: guide.progressFraction)
        .accessibilityElement()
        .accessibilityLabel(guide.isComplete ? "All steps done" : "\(guide.doneStepCount) of \(guide.steps.count) steps done")
    }
}
