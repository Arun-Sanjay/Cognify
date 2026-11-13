//
//  PrepSheetView.swift
//  Cognify
//
//  "Prepare a Lesson…" (Phase 6): what kind of help, what to prepare,
//  optionally narrower, from which materials, and whether to check the plan
//  first. Opus then prepares it in the background (one prep at a time; this
//  one queues behind any running), and a notification says when it's ready.
//
//    [ Explain ]  [ Work ]  [ Edit ]       teach me / guide me in an app / fix what I made
//    What should it prepare?               "Teach me TCP congestion control"
//    Narrow it (optional)                  "only slow start"
//    Materials                             all, or the ones ticked
//    ☑ Check the plan first                see the units before they're prepared
//
//  In ink (Cognify Phase 1): the sheet on the window's colour, fields on
//  surface-1 wells, overline labels, the chosen kind of help in the Violet
//  selection, and the footer on surface-1 under a hairline.
//

import SwiftUI

struct PrepSheetView: View {
    @ObservedObject var projectsSession: ProjectsSession
    let project: ProjectSummary
    let onClose: () -> Void

    @State private var taskType = PrepTaskType.explain
    @State private var request = ""
    @State private var focus = ""
    @State private var usesEveryMaterial = true
    @State private var chosenMaterialIDs: Set<String> = []
    @State private var checksPlanFirst = true
    @State private var isStarting = false
    @State private var problemMessage: String?
    @FocusState private var isRequestFocused: Bool

    private var materials: [StoredMaterial] {
        (projectsSession.materialsByProjectID[project.projectId] ?? []).filter { $0.status != .failed }
    }

    private var trimmedRequest: String { request.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var canPrepare: Bool {
        !trimmedRequest.isEmpty && !isStarting && (usesEveryMaterial || !chosenMaterialIDs.isEmpty)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 20) {
                    titleBlock
                    taskTypeChoice
                    requestField
                    focusField
                    materialsChoice
                    planCheckToggle
                }
                .padding(.horizontal, 24)
                .padding(.top, 22)
                .padding(.bottom, 16)
            }
            footer
        }
        .frame(width: 560)
        .frame(minHeight: 520, idealHeight: 640, maxHeight: 760)
        .background(CognifyDesign.Palette.windowBackground)
        // Violet for the segmented control, the checkbox and the focus ring.
        .tint(CognifyDesign.Palette.accent)
        .environment(\.colorScheme, .dark)
        .onAppear { isRequestFocused = true }
        .task {
            // The materials list is usually loaded by the project page already.
            if projectsSession.materialsByProjectID[project.projectId] == nil {
                await projectsSession.loadMaterials(projectID: project.projectId)
            }
        }
    }

    private var titleBlock: some View {
        VStack(alignment: .leading, spacing: 5) {
            OverlineLabel(project.name)
            Text("Prepare a Lesson")
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
        }
    }

    // MARK: Task type

    private var taskTypeChoice: some View {
        HStack(spacing: 10) {
            ForEach(PrepTaskType.allCases) { choice in
                PrepTaskTypeCard(taskType: choice, isSelected: taskType == choice) {
                    taskType = choice
                }
            }
        }
    }

    // MARK: Request and focus

    private var requestField: some View {
        PrepSheetField(title: "What should it prepare?") {
            TextField(requestPlaceholder, text: $request, axis: .vertical)
                .textFieldStyle(.plain)
                .font(CognifyDesign.Typography.messageBody)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(2...5)
                .focused($isRequestFocused)
        }
    }

    private var requestPlaceholder: String {
        switch taskType {
        case .explain: "Teach me TCP congestion control"
        case .work: "Walk me through turning on sync in Obsidian"
        case .edit: "Help me tighten the color grade of my short film"
        }
    }

    private var focusField: some View {
        PrepSheetField(
            title: "Narrow it",
            caption: "Optional: a sub-topic or a sub-task. Leave it empty for the whole thing; a big topic can be split into several lessons this way."
        ) {
            TextField(focusPlaceholder, text: $focus)
                .textFieldStyle(.plain)
                .font(CognifyDesign.Typography.messageBody)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
        }
    }

    private var focusPlaceholder: String {
        switch taskType {
        case .explain: "Only slow start"
        case .work: "Just the export settings"
        case .edit: "Only the night scenes"
        }
    }

    // MARK: Materials

    @ViewBuilder
    private var materialsChoice: some View {
        VStack(alignment: .leading, spacing: 8) {
            PrepSheetLabel(title: "Materials")
            if materials.isEmpty {
                Text("This subject has no materials yet, so Opus prepares from what it knows and the subject's instructions. Add PDFs, slides or notes on the subject's page for lessons that cite them.")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Picker("Materials", selection: $usesEveryMaterial) {
                    Text("All \(materials.count)").tag(true)
                    Text("Choose…").tag(false)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 200)
                if !usesEveryMaterial {
                    VStack(spacing: 0) {
                        ForEach(materials) { material in
                            PrepMaterialToggleRow(
                                material: material,
                                isChosen: chosenMaterialIDs.contains(material.materialId),
                                onToggle: {
                                    if chosenMaterialIDs.contains(material.materialId) {
                                        chosenMaterialIDs.remove(material.materialId)
                                    } else {
                                        chosenMaterialIDs.insert(material.materialId)
                                    }
                                }
                            )
                        }
                    }
                    .padding(4)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(CognifyDesign.Palette.surface1))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
                }
            }
        }
        .animation(.easeOut(duration: 0.18), value: usesEveryMaterial)
    }

    // MARK: Plan check

    private var planCheckToggle: some View {
        Toggle(isOn: $checksPlanFirst) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Check the plan first")
                    .font(CognifyDesign.Typography.body.weight(.semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                Text("See the units, their order and sources before they're prepared: remove, reorder, add or change focus, then approve.")
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .toggleStyle(.checkbox)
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
                Text(queueNote)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 12)
                Button("Cancel", action: onClose)
                    .buttonStyle(CognifySecondaryCapsuleButtonStyle())
                    .keyboardShortcut(.cancelAction)
                Button(action: startPrep) {
                    if isStarting {
                        ProgressView().controlSize(.small).scaleEffect(0.7).frame(width: 60)
                    } else {
                        Label("Prepare", systemImage: "sparkles")
                    }
                }
                .buttonStyle(CognifyProminentCapsuleButtonStyle())
                .disabled(!canPrepare)
                .keyboardShortcut(.defaultAction)
            }
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 14)
        .background(CognifyDesign.Palette.surface1)
        .overlay(alignment: .top) { Rectangle().fill(CognifyDesign.Palette.hairline).frame(height: 1) }
    }

    /// Prep runs one at a time (the subscription's limit is shared with live chats).
    private var queueNote: String {
        let preparingAhead = projectsSession.prepJobs.filter { $0.status == .queued || $0.status.isRunning }.count
        let ahead = preparingAhead == 0 ? "" : (preparingAhead == 1 ? " after the one already preparing" : " after the \(preparingAhead) already queued")
        return "Opus prepares it in the background\(ahead); you'll get a notification when it's ready."
    }

    private func startPrep() {
        guard canPrepare else { return }
        isStarting = true
        problemMessage = nil
        let trimmedFocus = focus.trimmingCharacters(in: .whitespacesAndNewlines)
        // Materials that are listed now (a removed one can't be chosen).
        let chosenMaterialIDsInOrder = materials.map(\.materialId).filter { chosenMaterialIDs.contains($0) }
        Task {
            let queuedJob = await projectsSession.startPrep(
                projectID: project.projectId,
                taskType: taskType,
                request: trimmedRequest,
                focus: trimmedFocus.isEmpty ? nil : trimmedFocus,
                materialIDs: usesEveryMaterial ? nil : chosenMaterialIDsInOrder,
                verifyPlan: checksPlanFirst
            )
            isStarting = false
            if queuedJob != nil {
                onClose()
            } else {
                problemMessage = projectsSession.problemMessage ?? "Couldn't start preparing."
            }
        }
    }
}

// MARK: - Pieces

/// One task type, as a card: its symbol, name and what it's for.
private struct PrepTaskTypeCard: View {
    let taskType: PrepTaskType
    let isSelected: Bool
    let onSelect: () -> Void

    @State private var isHovered = false

    var body: some View {
        let cardShape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        Button(action: onSelect) {
            VStack(alignment: .leading, spacing: 8) {
                Image(systemName: LessonUnitTypeLabel.systemImageName(for: taskType))
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(isSelected ? CognifyDesign.Palette.accent : CognifyDesign.Palette.secondaryText)
                    .frame(height: 22)
                Text(LessonUnitTypeLabel.name(for: taskType))
                    .font(CognifyDesign.Typography.body.weight(.semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                Text(LessonUnitTypeLabel.explanation(for: taskType))
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .padding(12)
            .frame(maxWidth: .infinity, minHeight: 112, alignment: .topLeading)
            .background {
                // A card (surface-2), tinted Violet when chosen.
                ZStack {
                    cardShape.fill(CognifyDesign.Palette.surface2)
                    cardShape.fill(isSelected ? CognifyDesign.Palette.selectedFill : (isHovered ? CognifyDesign.Palette.hoverFill : Color.clear))
                }
            }
            .overlay(cardShape.strokeBorder(isSelected ? CognifyDesign.Palette.selectedRim : (isHovered ? CognifyDesign.Palette.strongHairline : CognifyDesign.Palette.hairline), lineWidth: 1))
            .contentShape(cardShape)
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
        .animation(.easeOut(duration: 0.15), value: isSelected)
        .pointingHandCursorOnHover()
    }
}

/// A field's label, as an overline.
private struct PrepSheetLabel: View {
    let title: String

    var body: some View {
        OverlineLabel(title)
    }
}

/// A labelled text field on a graphite well, with an optional caption under it.
private struct PrepSheetField<Field: View>: View {
    let title: String
    var caption: String? = nil
    @ViewBuilder let field: () -> Field

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            PrepSheetLabel(title: title)
            field()
                .padding(.horizontal, 12)
                .padding(.vertical, 9)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(CognifyDesign.Palette.surface1))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(CognifyDesign.Palette.strongHairline, lineWidth: 1))
            if let caption {
                Text(caption)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

private struct PrepMaterialToggleRow: View {
    let material: StoredMaterial
    let isChosen: Bool
    let onToggle: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: onToggle) {
            HStack(spacing: 10) {
                Image(systemName: isChosen ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 14))
                    .foregroundStyle(isChosen ? CognifyDesign.Palette.accent : CognifyDesign.Palette.tertiaryText)
                Image(systemName: MaterialKindLabel.systemImageName(for: material.kind))
                    .font(.system(size: 12))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .frame(width: 18)
                Text(material.title)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Spacer(minLength: 8)
                Text(MaterialKindLabel.name(for: material.kind))
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            }
            .padding(.horizontal, 8)
            .frame(height: 30)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(isHovered ? CognifyDesign.Palette.hoverFill : Color.clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
    }
}
