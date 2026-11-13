//
//  LessonControlsView.swift
//  Cognify
//
//  The controls of the lesson the active chat is playing (Phase 6), shown
//  while it has one: in the full window above the composer, and in the
//  expanded island under the chat's title.
//
//    window   ◔  TCP congestion control                 ⏮  ⏸  ⏭  ✕
//                Unit 3 of 7 · Slow start · Paused
//                ●  ●  ━━  ○  ○  ○  ○                   ← tap a unit to go to it
//
//    island   ◔  TCP congestion control · 3 of 7   ● ● ━ ○ ○ ○ ○   ⏮ ⏸ ⏭ ✕
//
//  Done units are lit Violet, the current one is a wider, glowing Violet
//  bar, the rest are faint; hovering one names it. Stop clears the chat's
//  progress, so it asks once more in place (the island is a panel, where a
//  dialog would be out of place), in the soft red that means "wrong".
//
//  Look ("ink and living light", Cognify Phase 1): a solid ink card with a
//  1 px hairline (surface-2 in the window, like every card; surface-1 in
//  the island); Violet, the one accent, for play, the progress ring and the
//  unit dots; meaning colours in the status: "Your turn" in Indigo
//  (information), a retry in Amber ("almost"), a finished ring in Mint.
//  Play is a solid Violet button, not glass: it sits on a card, and glass
//  on a reading surface is what the design rules out.
//

import SwiftUI

struct LessonControlsView: View {
    enum Style {
        /// The full window, above the composer: two lines and the unit dots.
        case window
        /// The expanded island, under the chat's title: one line.
        case island
    }

    @ObservedObject var projectsSession: ProjectsSession
    let style: Style

    var body: some View {
        Group {
            if let progress = projectsSession.activeChatLessonProgress {
                LessonControlsBar(
                    progress: progress,
                    lesson: projectsSession.activeChatLesson,
                    style: style,
                    onAction: { action, unitIndex in projectsSession.controlActiveChatLesson(action, unitIndex: unitIndex) }
                )
                .transition(.opacity.combined(with: .move(edge: style == .window ? .bottom : .top)))
            }
        }
        .animation(CognifyDesign.Motion.islandOpen, value: projectsSession.activeChatLessonProgress != nil)
    }
}

/// The bar itself, from plain values (the window, the island and snapshots).
struct LessonControlsBar: View {
    let progress: LessonProgress
    /// Loaded a moment after the progress: until then units are numbered, not named.
    let lesson: Lesson?
    let style: LessonControlsView.Style
    let onAction: (LessonControlAction, Int?) -> Void

    @State private var isConfirmingStop = false
    @State private var stopConfirmationResetTask: Task<Void, Never>?

    private var cardShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: style == .window ? CognifyDesign.Metrics.cardCornerRadius : CognifyDesign.Metrics.rowCornerRadius, style: .continuous)
    }

    var body: some View {
        Group {
            switch style {
            case .window: windowLayout
            case .island: islandLayout
            }
        }
        .background(cardShape.fill(style == .window ? CognifyDesign.Palette.surface2 : CognifyDesign.Palette.surface1))
        .overlay(cardShape.strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
        .animation(.easeOut(duration: 0.18), value: progress)
        .animation(.easeOut(duration: 0.15), value: isConfirmingStop)
    }

    private var windowLayout: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 10) {
                LessonProgressRing(fraction: completedFraction, isFinished: progress.state == .finished, diameter: 22)
                VStack(alignment: .leading, spacing: 2) {
                    Text(progress.lessonTitle)
                        .font(CognifyDesign.Typography.body.weight(.semibold))
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .lineLimit(1)
                    statusText(statusLine)
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                Spacer(minLength: 8)
                transportControls
            }
            LessonUnitDots(progress: progress, lesson: lesson, maximumDotCount: 24, onJump: { unitIndex in onAction(.jump, unitIndex) })
                .padding(.leading, 32)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    private var islandLayout: some View {
        HStack(spacing: 10) {
            LessonProgressRing(fraction: completedFraction, isFinished: progress.state == .finished, diameter: 16)
            VStack(alignment: .leading, spacing: 1) {
                Text(progress.lessonTitle)
                    .font(CognifyDesign.Typography.islandLabel)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .lineLimit(1)
                statusText(shortStatusLine)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .lineLimit(1)
            }
            .layoutPriority(1)
            Spacer(minLength: 6)
            LessonUnitDots(progress: progress, lesson: lesson, maximumDotCount: 12, onJump: { unitIndex in onAction(.jump, unitIndex) })
                .frame(maxWidth: 150, alignment: .trailing)
            transportControls
        }
        .padding(.horizontal, 10)
        .frame(height: 40)
    }

    // MARK: Transport

    private var transportControls: some View {
        HStack(spacing: style == .window ? 6 : 4) {
            LessonControlButton(systemImageName: "backward.end.fill", helpText: "Previous unit", isEnabled: progress.currentUnitIndex > 0) {
                onAction(.previous, nil)
            }
            playPauseButton
            LessonControlButton(
                systemImageName: "forward.end.fill",
                helpText: progress.state == .waitingForAnswer ? "Skip this question" : "Next unit",
                isEnabled: progress.state != .finished
            ) {
                onAction(.next, nil)
            }
            stopButton
        }
    }

    @ViewBuilder
    private var playPauseButton: some View {
        let diameter: CGFloat = style == .window ? 32 : 28
        // What play means depends on where the lesson is (the bridge's LessonPlayer):
        // paused carries on from the next sentence, a question is asked again, a finished lesson starts over.
        let control: (systemImageName: String, helpText: String, action: LessonControlAction) = switch progress.state {
        case .presenting: ("pause.fill", "Pause", .pause)
        case .paused: ("play.fill", "Carry on", .play)
        case .notStarted: ("play.fill", "Play", .play)
        case .waitingForAnswer: ("speaker.wave.2.fill", "Ask the question again (answer by talking or typing; Next skips it)", .play)
        case .finished: ("arrow.counterclockwise", "Start over", .play)
        }
        // The bar's one primary control: ink on Violet (5.8:1; white would be 3.4:1).
        Button(action: { onAction(control.action, nil) }) {
            Image(systemName: control.systemImageName)
                .font(.system(size: style == .window ? 12 : 11, weight: .bold))
                .foregroundStyle(CognifyDesign.Palette.textOnAccent)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: diameter, height: diameter)
                .background(Circle().fill(CognifyDesign.Palette.accent))
                .overlay(Circle().strokeBorder(Color.white.opacity(0.22), lineWidth: 1))
                .shadow(color: CognifyDesign.Palette.accent.opacity(0.35), radius: 6)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .help(control.helpText)
        .accessibilityLabel(control.helpText)
        .pointingHandCursorOnHover()
    }

    /// Two clicks: the first turns it into "End lesson" for a few seconds.
    @ViewBuilder
    private var stopButton: some View {
        if isConfirmingStop {
            Button(action: {
                stopConfirmationResetTask?.cancel()
                isConfirmingStop = false
                onAction(.stop, nil)
            }) {
                // Ending throws the progress away: the soft red of "wrong", as a tint, never a flash.
                Text("End lesson")
                    .font(CognifyDesign.Typography.meta.weight(.semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .padding(.horizontal, 9)
                    .frame(height: 24)
                    .meaningBackground(.wrong, in: Capsule(), opacity: 0.2)
            }
            .buttonStyle(.plain)
            .help("End the lesson in this chat")
            .pointingHandCursorOnHover()
            .transition(.opacity)
        } else {
            LessonControlButton(systemImageName: "xmark", helpText: "End the lesson (its progress in this chat is cleared)", isEnabled: true) {
                isConfirmingStop = true
                stopConfirmationResetTask?.cancel()
                stopConfirmationResetTask = Task {
                    try? await Task.sleep(nanoseconds: 3_000_000_000)
                    guard !Task.isCancelled else { return }
                    isConfirmingStop = false
                }
            }
        }
    }

    // MARK: Words

    private var completedFraction: Double {
        guard progress.unitCount > 0 else { return 0 }
        if progress.state == .finished { return 1 }
        return Double(min(progress.completedUnitIds.count, progress.unitCount)) / Double(progress.unitCount)
    }

    private var currentUnitTitle: String? {
        guard let lesson, lesson.units.indices.contains(progress.currentUnitIndex) else { return nil }
        return lesson.units[progress.currentUnitIndex].title
    }

    private var unitPosition: String {
        "Unit \(min(progress.currentUnitIndex + 1, max(progress.unitCount, 1))) of \(progress.unitCount)"
    }

    /// "Unit 3 of 7 · Slow start · Paused"
    private var statusLine: String {
        if progress.state == .finished { return "Finished · \(progress.unitCount) units" }
        var parts = [unitPosition]
        if let currentUnitTitle { parts.append(currentUnitTitle) }
        if let stateDescription { parts.append(stateDescription) }
        return parts.joined(separator: " · ")
    }

    /// "3 of 7 · Paused"
    private var shortStatusLine: String {
        if progress.state == .finished { return "Finished" }
        let position = "\(min(progress.currentUnitIndex + 1, max(progress.unitCount, 1))) of \(progress.unitCount)"
        return [position, stateDescription ?? currentUnitTitle].compactMap { $0 }.joined(separator: " · ")
    }

    /// The status line, with the state's part in its meaning colour.
    private func statusText(_ line: String) -> Text {
        guard let stateDescription, let stateColor = stateMeaningColor,
              let stateRange = line.range(of: stateDescription, options: .backwards) else { return Text(line) }
        let before = String(line[..<stateRange.lowerBound])
        let after = String(line[stateRange.upperBound...])
        return Text("\(before)\(Text(stateDescription).foregroundStyle(stateColor))\(after)")
    }

    /// "Your turn" is information (Indigo); a retry is "almost" (Amber).
    private var stateMeaningColor: Color? {
        switch progress.state {
        case .waitingForAnswer:
            progress.attemptsOnCurrentQuestion > 0 ? CognifyMeaning.almost.color : CognifyMeaning.info.color
        case .presenting, .paused, .notStarted, .finished:
            nil
        }
    }

    private var stateDescription: String? {
        switch progress.state {
        case .presenting: nil
        case .paused: "Paused"
        case .notStarted: "Not started"
        case .waitingForAnswer:
            progress.attemptsOnCurrentQuestion > 0 ? "Your turn (try \(progress.attemptsOnCurrentQuestion + 1))" : "Your turn"
        case .finished: "Finished"
        }
    }
}

/// One dot per unit; tap one to go there. Long lessons get a bar instead (the dots wouldn't fit).
private struct LessonUnitDots: View {
    let progress: LessonProgress
    let lesson: Lesson?
    /// More units than this get a bar (the dots wouldn't fit).
    let maximumDotCount: Int
    let onJump: (Int) -> Void

    var body: some View {
        if progress.unitCount <= maximumDotCount {
            HStack(spacing: 5) {
                ForEach(0..<max(progress.unitCount, 0), id: \.self) { unitIndex in
                    LessonUnitDot(
                        unitState: unitState(at: unitIndex),
                        helpText: helpText(forUnitAt: unitIndex),
                        onTap: { onJump(unitIndex) }
                    )
                }
            }
        } else {
            longLessonBar
        }
    }

    private var longLessonBar: some View {
        GeometryReader { barGeometry in
            let unitWidth = barGeometry.size.width / CGFloat(max(progress.unitCount, 1))
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.14))
                Capsule()
                    .fill(CognifyDesign.Palette.accent)
                    .frame(width: unitWidth * CGFloat(progress.currentUnitIndex + 1))
            }
            .contentShape(Rectangle())
            .onTapGesture(coordinateSpace: .local) { tapLocation in
                onJump(min(max(Int(tapLocation.x / max(unitWidth, 1)), 0), progress.unitCount - 1))
            }
        }
        .frame(height: 5)
        .help("Unit \(progress.currentUnitIndex + 1) of \(progress.unitCount). Click to go to another.")
        .pointingHandCursorOnHover()
    }

    private func unitState(at unitIndex: Int) -> LessonUnitDot.UnitState {
        if progress.state == .finished { return .done }
        if unitIndex == progress.currentUnitIndex { return .current }
        if let lesson, lesson.units.indices.contains(unitIndex) {
            return progress.completedUnitIds.contains(lesson.units[unitIndex].unitID) ? .done : .upcoming
        }
        // Before the lesson's loaded: everything before the current unit counts as done.
        return unitIndex < progress.currentUnitIndex ? .done : .upcoming
    }

    /// "Unit 4: Slow start (check)"
    private func helpText(forUnitAt unitIndex: Int) -> String {
        guard let lesson, lesson.units.indices.contains(unitIndex) else { return "Go to unit \(unitIndex + 1)" }
        let unit = lesson.units[unitIndex]
        let typeName = unit.type.map { LessonUnitTypeLabel.name(for: $0).lowercased() } ?? "unit"
        return "Unit \(unitIndex + 1): \(unit.title) (\(typeName))"
    }
}

private struct LessonUnitDot: View {
    enum UnitState {
        case done
        case current
        case upcoming
    }

    let unitState: UnitState
    let helpText: String
    let onTap: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: onTap) {
            Capsule()
                .fill(fillColor)
                .frame(width: unitState == .current ? 16 : 6, height: 6)
                .shadow(color: CognifyDesign.Palette.accent.opacity(unitState == .current ? 0.6 : 0), radius: 4)
                // A bigger target than the dot itself.
                .padding(.vertical, 5)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help(helpText)
        .accessibilityLabel(helpText)
        .pointingHandCursorOnHover()
        .animation(.spring(response: 0.3, dampingFraction: 0.8), value: unitState)
    }

    private var fillColor: Color {
        switch unitState {
        case .current: CognifyDesign.Palette.accent
        case .done: CognifyDesign.Palette.accent.opacity(isHovered ? 0.85 : 0.55)
        case .upcoming: Color.white.opacity(isHovered ? 0.45 : 0.2)
        }
    }
}

/// A small round button in the lesson controls (previous, next, stop).
private struct LessonControlButton: View {
    let systemImageName: String
    let helpText: String
    let isEnabled: Bool
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImageName)
                .font(.system(size: systemImageName == "xmark" ? 10 : 11, weight: .bold))
                .foregroundStyle(foregroundColor)
                .frame(width: 26, height: 26)
                .background(Circle().fill(isHovered && isEnabled ? CognifyDesign.Palette.hoverFill : Color.clear))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(!isEnabled)
        .onHover { isHovered = $0 }
        .help(helpText)
        .accessibilityLabel(helpText)
        .pointingHandCursorOnHover()
    }

    private var foregroundColor: Color {
        guard isEnabled else { return CognifyDesign.Palette.tertiaryText.opacity(0.5) }
        return isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText
    }
}

/// How much of the lesson is done: a Violet arc on a faint track; finished,
/// a Mint ring with a check (like the guide's ring). Also the prep progress
/// on the project page and in the island.
struct LessonProgressRing: View {
    let fraction: Double
    let isFinished: Bool
    let diameter: CGFloat

    var body: some View {
        let lineWidth = max(1.8, diameter * 0.13)
        let arcColor = isFinished ? CognifyMeaning.correct.color : CognifyDesign.Palette.accent
        ZStack {
            Circle().stroke(Color.white.opacity(0.12), lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: isFinished ? 1 : min(max(fraction, 0), 1))
                .stroke(arcColor, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
            if isFinished {
                Image(systemName: "checkmark")
                    .font(.system(size: diameter * 0.42, weight: .heavy))
                    .foregroundStyle(arcColor)
            } else {
                Image(systemName: "graduationcap.fill")
                    .font(.system(size: diameter * 0.4, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
            }
        }
        .frame(width: diameter, height: diameter)
        .animation(.easeOut(duration: 0.25), value: fraction)
        .accessibilityElement()
        .accessibilityLabel(isFinished ? "Finished" : "\(Int((min(max(fraction, 0), 1) * 100).rounded())) percent done")
    }
}

/// Names and symbols of task and unit types, shared by the project page, the prep sheet and the plan editor.
enum LessonUnitTypeLabel {
    static func name(for unitType: LessonUnitType) -> String {
        switch unitType {
        case .concept: "Concept"
        case .walkthrough: "Walkthrough"
        case .check: "Check"
        case .video: "Video"
        }
    }

    static func systemImageName(for unitType: LessonUnitType) -> String {
        switch unitType {
        case .concept: "scribble.variable"
        case .walkthrough: "checklist"
        case .check: "questionmark.circle"
        case .video: "play.rectangle"
        }
    }

    /// What the unit does, for the plan editor's type menu.
    static func explanation(for unitType: LessonUnitType) -> String {
        switch unitType {
        case .concept: "Explained out loud while a diagram builds on the canvas"
        case .walkthrough: "Steps in a real app, in the guide, with the pointer showing where"
        case .check: "Questions to answer; a wrong answer gets another angle"
        case .video: "A lecture scene (coming later)"
        }
    }

    static func name(for taskType: PrepTaskType) -> String {
        switch taskType {
        case .explain: "Explain"
        case .work: "Work"
        case .edit: "Edit"
        }
    }

    static func systemImageName(for taskType: PrepTaskType) -> String {
        switch taskType {
        case .explain: "graduationcap"
        case .work: "cursorarrow.click.2"
        case .edit: "pencil.and.outline"
        }
    }

    static func explanation(for taskType: PrepTaskType) -> String {
        switch taskType {
        case .explain: "Teach me a topic"
        case .work: "Guide me through doing something in an app"
        case .edit: "Help me improve or fix something I made"
        }
    }
}
