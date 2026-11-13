//
//  LessonPlanEditorView.swift
//  Cognify
//
//  The plan of a lesson being prepared (Phase 6). With "Check the plan
//  first", prep stops after planning and waits here: the user removes,
//  reorders (drag, or the row's menu), adds units and changes what each one
//  focuses on, then approves, and Opus prepares the units from this plan.
//  Opened for any other lesson, it shows the plan read-only.
//
//    TCP congestion control                       (title and summary editable)
//    ≡ 1  Concept      Why the network needs it            ~6 min   🗑
//         Focus: senders slow down before routers drop packets
//         [Kurose & Ross, p. 245] [Lecture 7, slide 12]
//    ≡ 2  Check        …
//    + Add a unit      type · title · focus
//                                     7 units · about 42 min   [Cancel] [Approve and Prepare]
//
//  In ink (Cognify Phase 1): an overline over the title, each unit a
//  surface-2 card with a hairline, the footer on surface-1, and Violet for
//  the main action and the focus ring.
//

import SwiftUI

struct LessonPlanEditorView: View {
    @ObservedObject var projectsSession: ProjectsSession
    let projectID: String
    let lessonID: String
    let onClose: () -> Void

    @State private var plan = LessonPlan(title: "", summary: "", units: [])
    @State private var hasLoaded = false
    @State private var loadedLesson: Lesson?
    @State private var isApproving = false
    @State private var problemMessage: String?
    @State private var newUnitType = LessonUnitType.concept
    @State private var newUnitTitle = ""
    @State private var newUnitFocus = ""
    @FocusState private var isNewUnitTitleFocused: Bool

    /// Unit types the user can add or switch to (video is for a later phase).
    private static let editableUnitTypes: [LessonUnitType] = [.concept, .walkthrough, .check]

    /// Live: another view may approve or cancel it meanwhile.
    private var prepJob: PrepJob? { projectsSession.prepJob(forLessonID: lessonID) }
    private var isEditable: Bool { prepJob?.status == .awaitingApproval }

    private var canApprove: Bool {
        isEditable && !isApproving && !plan.units.isEmpty
            && !plan.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && plan.units.allSatisfy { !$0.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    var body: some View {
        VStack(spacing: 0) {
            if !hasLoaded {
                ProgressView()
                    .controlSize(.small)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if plan.units.isEmpty && !isEditable {
                VStack(spacing: 8) {
                    Text("No plan yet")
                        .font(CognifyDesign.Typography.rowTitle)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    Text("Opus writes the plan first; it shows here once it's done.")
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                header
                unitList
            }
            footer
        }
        .frame(width: 680)
        .frame(minHeight: 520, idealHeight: 680, maxHeight: 820)
        .background(CognifyDesign.Palette.windowBackground)
        .tint(CognifyDesign.Palette.accent)
        .environment(\.colorScheme, .dark)
        .task { await load() }
    }

    private func load() async {
        let details = await projectsSession.lessonDetails(projectID: projectID, lessonID: lessonID)
        loadedLesson = details?.lesson
        if let loadedPlan = details?.plan {
            plan = loadedPlan
        } else if let lesson = details?.lesson {
            // A lesson prepared without its plan saved: its units stand in for one.
            plan = LessonPlan(
                title: lesson.title,
                summary: lesson.summary,
                units: lesson.units.map { unit in
                    LessonPlanUnit(unitId: unit.unitID, type: unit.type ?? .concept, title: unit.title, focus: "", sources: unit.sources, estimatedMinutes: 0)
                }
            )
        }
        if details == nil { problemMessage = projectsSession.problemMessage }
        hasLoaded = true
    }

    // MARK: Header

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                OverlineLabel(isEditable ? "Check the plan" : "Lesson plan")
                if let prepJob, prepJob.focus?.isEmpty == false {
                    Text("only \(prepJob.focus!)")
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(CognifyDesign.Palette.selectedFill))
                        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.selectedRim, lineWidth: 1))
                }
            }
            if isEditable {
                TextField("Title", text: $plan.title)
                    .textFieldStyle(.plain)
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                TextField("What the lesson covers", text: $plan.summary, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .lineLimit(1...4)
            } else {
                Text(plan.title)
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .textSelection(.enabled)
                if !plan.summary.isEmpty {
                    Text(plan.summary)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 24)
        .padding(.top, 20)
        .padding(.bottom, 10)
    }

    // MARK: Units

    private var unitList: some View {
        List {
            ForEach($plan.units) { $unit in
                let unitIndex = plan.units.firstIndex { $0.unitId == unit.unitId } ?? 0
                LessonPlanUnitRow(
                    unit: $unit,
                    unitNumber: unitIndex + 1,
                    isEditable: isEditable,
                    unitTypes: Self.editableUnitTypes,
                    onOpenSource: { source in
                        projectsSession.openMaterial(source.materialId, inProject: projectID, pageNumber: source.pageNumber)
                    },
                    onMoveUp: unitIndex > 0 ? { moveUnit(at: unitIndex, by: -1) } : nil,
                    onMoveDown: unitIndex < plan.units.count - 1 ? { moveUnit(at: unitIndex, by: 1) } : nil,
                    onDelete: { removeUnit(unit.unitId) }
                )
                .listRowInsets(EdgeInsets(top: 3, leading: 14, bottom: 3, trailing: 14))
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
            .onMove(perform: isEditable ? { sourceOffsets, destinationOffset in
                plan.units.move(fromOffsets: sourceOffsets, toOffset: destinationOffset)
            } : nil)

            if isEditable {
                newUnitRow
                    .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 12, trailing: 14))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .animation(.easeOut(duration: 0.2), value: plan.units.map(\.unitId))
    }

    private func moveUnit(at unitIndex: Int, by offset: Int) {
        let destinationIndex = unitIndex + offset
        guard plan.units.indices.contains(unitIndex), plan.units.indices.contains(destinationIndex) else { return }
        plan.units.swapAt(unitIndex, destinationIndex)
    }

    private func removeUnit(_ unitID: String) {
        plan.units.removeAll { $0.unitId == unitID }
    }

    /// "Add a unit": its type, a title, and (optionally) what it should focus on.
    private var newUnitRow: some View {
        let rowShape = RoundedRectangle(cornerRadius: CognifyDesign.Metrics.rowCornerRadius, style: .continuous)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: "plus")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .frame(width: 22)
                LessonUnitTypeMenu(unitType: $newUnitType, unitTypes: Self.editableUnitTypes)
                TextField("Add a unit", text: $newUnitTitle)
                    .textFieldStyle(.plain)
                    .font(CognifyDesign.Typography.body.weight(.semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .focused($isNewUnitTitleFocused)
                    .onSubmit(addNewUnit)
                Button("Add", action: addNewUnit)
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle(isSmall: true))
                    .disabled(newUnitTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if !newUnitTitle.isEmpty || !newUnitFocus.isEmpty {
                TextField("What it should focus on (optional)", text: $newUnitFocus, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .lineLimit(1...3)
                    .padding(.leading, 30)
                    .onSubmit(addNewUnit)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 9)
        .background(rowShape.strokeBorder(style: StrokeStyle(lineWidth: 1, dash: [4, 3])).foregroundStyle(CognifyDesign.Palette.strongHairline))
        .animation(.easeOut(duration: 0.15), value: newUnitTitle.isEmpty)
    }

    private func addNewUnit() {
        let trimmedTitle = newUnitTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedTitle.isEmpty else { return }
        plan.units.append(LessonPlanUnit(
            unitId: nextUnitID(),
            type: newUnitType,
            title: trimmedTitle,
            focus: newUnitFocus.trimmingCharacters(in: .whitespacesAndNewlines),
            // Opus finds the sources when it prepares the unit.
            sources: [],
            estimatedMinutes: Self.defaultEstimatedMinutes(for: newUnitType)
        ))
        newUnitTitle = ""
        newUnitFocus = ""
        isNewUnitTitleFocused = true
    }

    /// "u1", "u2"…: one past the highest number in the plan, so an ID is never reused.
    private func nextUnitID() -> String {
        let highestUnitNumber = plan.units.compactMap { unit -> Int? in
            guard unit.unitId.hasPrefix("u") else { return nil }
            return Int(unit.unitId.dropFirst())
        }.max() ?? 0
        return "u\(highestUnitNumber + 1)"
    }

    private static func defaultEstimatedMinutes(for unitType: LessonUnitType) -> Int {
        switch unitType {
        case .concept: 5
        case .walkthrough: 6
        case .check: 3
        case .video: 4
        }
    }

    // MARK: Footer

    private var footer: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let problemMessage {
                Label(problemMessage, systemImage: "exclamationmark.triangle.fill")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.problem)
                    .lineLimit(3)
            }
            HStack(spacing: 10) {
                Text(footerNote)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 12)
                if isEditable {
                    Button("Later", action: onClose)
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                        .keyboardShortcut(.cancelAction)
                        .help("Close; the plan waits for you in the subject")
                    Button(action: approve) {
                        if isApproving {
                            ProgressView().controlSize(.small).scaleEffect(0.7).frame(width: 120)
                        } else {
                            Label("Approve and Prepare", systemImage: "checkmark")
                        }
                    }
                    .buttonStyle(CognifyProminentCapsuleButtonStyle())
                    .disabled(!canApprove)
                    .keyboardShortcut(.defaultAction)
                } else {
                    Button("Close", action: onClose)
                        .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                        .keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 14)
        .background(CognifyDesign.Palette.surface1)
        .overlay(alignment: .top) { Rectangle().fill(CognifyDesign.Palette.hairline).frame(height: 1) }
    }

    /// "7 units · about 42 min", and what happens next.
    private var footerNote: String {
        let unitCountText = plan.units.count == 1 ? "1 unit" : "\(plan.units.count) units"
        let totalMinutes = plan.units.reduce(0) { $0 + max($1.estimatedMinutes, 0) }
        let lengthText = totalMinutes > 0 ? "\(unitCountText) · about \(totalMinutes) min" : unitCountText
        guard isEditable else {
            if let prepJob, prepJob.status.isUnfinished { return "\(lengthText) · \(prepJob.currentActivity)" }
            return lengthText
        }
        if plan.units.contains(where: { $0.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) {
            return "\(lengthText) · every unit needs a title"
        }
        return "\(lengthText) · then Opus prepares them in the background"
    }

    private func approve() {
        guard canApprove, let prepJob else { return }
        isApproving = true
        problemMessage = nil
        var approvedPlan = plan
        approvedPlan.title = plan.title.trimmingCharacters(in: .whitespacesAndNewlines)
        approvedPlan.summary = plan.summary.trimmingCharacters(in: .whitespacesAndNewlines)
        approvedPlan.units = plan.units.map { unit in
            var trimmedUnit = unit
            trimmedUnit.title = unit.title.trimmingCharacters(in: .whitespacesAndNewlines)
            trimmedUnit.focus = unit.focus.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmedUnit
        }
        Task {
            let didApprove = await projectsSession.approvePlan(approvedPlan, forJob: prepJob.jobId)
            isApproving = false
            if didApprove {
                onClose()
            } else {
                problemMessage = projectsSession.problemMessage ?? "Couldn't approve the plan."
            }
        }
    }
}

// MARK: - Unit row

private struct LessonPlanUnitRow: View {
    @Binding var unit: LessonPlanUnit
    let unitNumber: Int
    let isEditable: Bool
    let unitTypes: [LessonUnitType]
    let onOpenSource: (LessonSourceReference) -> Void
    let onMoveUp: (() -> Void)?
    let onMoveDown: (() -> Void)?
    let onDelete: () -> Void

    @State private var isHovered = false

    var body: some View {
        let rowShape = RoundedRectangle(cornerRadius: CognifyDesign.Metrics.rowCornerRadius, style: .continuous)
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if isEditable {
                Image(systemName: "line.3.horizontal")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText.opacity(isHovered ? 1 : 0.5))
                    .frame(width: 14)
                    .help("Drag to reorder")
            }
            Text("\(unitNumber)")
                .font(CognifyDesign.Typography.metric(size: 12))
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                .frame(minWidth: 14, alignment: .trailing)
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if isEditable && unit.type != .video {
                        LessonUnitTypeMenu(unitType: $unit.type, unitTypes: unitTypes)
                    } else {
                        LessonUnitTypeBadge(unitType: unit.type)
                    }
                    if isEditable {
                        TextField("Unit title", text: $unit.title)
                            .textFieldStyle(.plain)
                            .font(CognifyDesign.Typography.body.weight(.semibold))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                    } else {
                        Text(unit.title)
                            .font(CognifyDesign.Typography.body.weight(.semibold))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                            .lineLimit(2)
                    }
                    Spacer(minLength: 6)
                    minutesControl
                }
                if isEditable {
                    TextField("What this unit focuses on", text: $unit.focus, axis: .vertical)
                        .textFieldStyle(.plain)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .lineLimit(1...4)
                } else if !unit.focus.isEmpty {
                    Text(unit.focus)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !unit.sources.isEmpty {
                    LessonSourceChips(sources: unit.sources, onOpen: onOpenSource)
                }
            }
            if isEditable {
                ProjectPageIconButton(systemImageName: "trash", helpText: "Remove this unit", action: onDelete)
                    .opacity(isHovered ? 1 : 0)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(rowShape.fill(CognifyDesign.Palette.surface2))
        .overlay(rowShape.strokeBorder(isHovered ? CognifyDesign.Palette.strongHairline : CognifyDesign.Palette.hairline, lineWidth: 1))
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
        .contextMenu {
            if isEditable {
                Button("Move Up") { onMoveUp?() }.disabled(onMoveUp == nil)
                Button("Move Down") { onMoveDown?() }.disabled(onMoveDown == nil)
                Divider()
                Button("Remove Unit", role: .destructive, action: onDelete)
            }
        }
    }

    @ViewBuilder
    private var minutesControl: some View {
        if isEditable {
            Stepper(value: $unit.estimatedMinutes, in: 1...60) {
                Text("~\(unit.estimatedMinutes) min")
                    .font(CognifyDesign.Typography.meta)
                    .monospacedDigit()
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            }
            .controlSize(.mini)
            .fixedSize()
            .help("About how long it takes")
        } else if unit.estimatedMinutes > 0 {
            Text("~\(unit.estimatedMinutes) min")
                .font(CognifyDesign.Typography.meta)
                .monospacedDigit()
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
        }
    }
}

/// A unit's type as a small capsule with its symbol ("Concept").
private struct LessonUnitTypeBadge: View {
    let unitType: LessonUnitType

    var body: some View {
        Label(LessonUnitTypeLabel.name(for: unitType), systemImage: LessonUnitTypeLabel.systemImageName(for: unitType))
            .labelStyle(.titleAndIcon)
            .font(CognifyDesign.Typography.meta)
            .foregroundStyle(CognifyDesign.Palette.secondaryText)
            .padding(.horizontal, 8)
            .frame(height: 20)
            .background(Capsule().fill(CognifyDesign.Palette.hoverFill))
            .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
            .fixedSize()
            .help(LessonUnitTypeLabel.explanation(for: unitType))
    }
}

/// The badge as a menu, to change the unit's type.
private struct LessonUnitTypeMenu: View {
    @Binding var unitType: LessonUnitType
    let unitTypes: [LessonUnitType]

    var body: some View {
        Menu {
            ForEach(unitTypes) { choice in
                Button(action: { unitType = choice }) {
                    Label("\(LessonUnitTypeLabel.name(for: choice)): \(LessonUnitTypeLabel.explanation(for: choice))", systemImage: LessonUnitTypeLabel.systemImageName(for: choice))
                }
            }
        } label: {
            LessonUnitTypeBadge(unitType: unitType)
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .pointingHandCursorOnHover()
    }
}

/// A unit's sources as chips ("Kurose & Ross, p. 245"); a click opens the page.
struct LessonSourceChips: View {
    let sources: [LessonSourceReference]
    let onOpen: (LessonSourceReference) -> Void

    var body: some View {
        // Wraps onto more lines when there are many.
        LessonSourceChipFlowLayout(spacing: 6) {
            ForEach(sources, id: \.self) { source in
                LessonSourceChip(source: source) { onOpen(source) }
            }
        }
    }
}

private struct LessonSourceChip: View {
    let source: LessonSourceReference
    let onOpen: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 5) {
                Image(systemName: "book.closed")
                    .font(.system(size: 9, weight: .semibold))
                Text("\(source.title), \(source.pageLabel)")
                    .font(.system(size: 11, weight: .medium))
                    .lineLimit(1)
            }
            .foregroundStyle(isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
            .padding(.horizontal, 8)
            .frame(height: 20)
            .background(Capsule().fill(isHovered ? CognifyDesign.Palette.selectedFill : CognifyDesign.Palette.hoverFill))
            .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help("Open \(source.title) at \(source.pageLabel)")
        .pointingHandCursorOnHover()
    }
}

/// Lays chips out left to right, wrapping onto new lines.
private struct LessonSourceChipFlowLayout: Layout {
    let spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maximumWidth = proposal.width ?? .infinity
        var lineWidth: CGFloat = 0
        var lineHeight: CGFloat = 0
        var totalHeight: CGFloat = 0
        var widestLine: CGFloat = 0
        for subview in subviews {
            let subviewSize = subview.sizeThatFits(.unspecified)
            if lineWidth > 0, lineWidth + spacing + subviewSize.width > maximumWidth {
                totalHeight += lineHeight + spacing
                widestLine = max(widestLine, lineWidth)
                lineWidth = 0
                lineHeight = 0
            }
            lineWidth += (lineWidth > 0 ? spacing : 0) + subviewSize.width
            lineHeight = max(lineHeight, subviewSize.height)
        }
        widestLine = max(widestLine, lineWidth)
        return CGSize(width: min(widestLine, maximumWidth), height: totalHeight + lineHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var origin = CGPoint(x: bounds.minX, y: bounds.minY)
        var lineHeight: CGFloat = 0
        for subview in subviews {
            let subviewSize = subview.sizeThatFits(.unspecified)
            if origin.x > bounds.minX, origin.x + subviewSize.width > bounds.maxX {
                origin.x = bounds.minX
                origin.y += lineHeight + spacing
                lineHeight = 0
            }
            subview.place(at: origin, proposal: ProposedViewSize(subviewSize))
            origin.x += subviewSize.width + spacing
            lineHeight = max(lineHeight, subviewSize.height)
        }
    }
}
