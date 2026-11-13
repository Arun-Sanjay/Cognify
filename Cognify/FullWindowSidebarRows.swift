//
//  FullWindowSidebarRows.swift
//  Cognify
//
//  The full window's sidebar rows, apart from the chat row (ChatRowView,
//  shared with the island): the four screens at the top (Today, Learn, Map,
//  Practice), section headers, a subject in the Library, the quiet "New …"
//  rows, and Settings at the bottom.
//
//  Every row draws its own hover and selection, like the chat rows: a
//  graphite capsule on hover, a Violet tint with a Violet rim when selected
//  (Violet is the one accent). They line up on one grid: an 18 pt gutter
//  (where a chat's unread dot goes), a 32 pt icon or avatar column, then the
//  title.
//
//  Plain views of plain values, so tools/ui-snapshots can draw them outside
//  the system List (which it can't).
//

import AppKit
import SwiftUI

private enum SidebarRowMetrics {
    /// Where a chat row's unread dot sits; the other rows leave it empty.
    static let leadingGutterWidth: CGFloat = 18
    /// The avatar column (`sidebarAvatarDiameter`): icons centre in it.
    static let iconColumnWidth: CGFloat = CognifyDesign.Metrics.sidebarAvatarDiameter
    static let destinationRowHeight: CGFloat = 32

    static var rowShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: CognifyDesign.Metrics.rowCornerRadius, style: .continuous)
    }
}

/// The hover and selection capsule every sidebar row draws behind itself.
private struct SidebarRowBackground: View {
    let isSelected: Bool
    let isHovered: Bool

    var body: some View {
        if isSelected || isHovered {
            SidebarRowMetrics.rowShape
                .fill(isSelected ? CognifyDesign.Palette.selectedFill : CognifyDesign.Palette.hoverFill)
                .overlay(SidebarRowMetrics.rowShape.strokeBorder(isSelected ? CognifyDesign.Palette.selectedRim : CognifyDesign.Palette.hoverRim, lineWidth: 1))
        }
    }
}

// MARK: - Screens

/// Today, Learn, Map or Practice: an icon and the screen's name.
struct SidebarDestinationRow: View {
    let destination: FullWindowDestination
    let isSelected: Bool
    let onSelect: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: onSelect) {
            HStack(spacing: 0) {
                Color.clear.frame(width: SidebarRowMetrics.leadingGutterWidth)
                Image(systemName: destination.systemImageName)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(isSelected ? CognifyDesign.Palette.accent : CognifyDesign.Palette.secondaryText)
                    .frame(width: SidebarRowMetrics.iconColumnWidth)
                    .padding(.trailing, 10)
                    .accessibilityHidden(true)
                Text(destination.title)
                    .font(CognifyDesign.Typography.body.weight(isSelected ? .semibold : .medium))
                    .foregroundStyle(isSelected || isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .frame(height: SidebarRowMetrics.destinationRowHeight)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(SidebarRowMetrics.rowShape)
            .background(SidebarRowBackground(isSelected: isSelected, isHovered: isHovered))
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
        .accessibilityAddTraits(isSelected ? [.isSelected] : [])
        .pointingHandCursorOnHover()
    }
}

/// A sidebar section's title ("Library", "Chats"), as an overline.
struct SidebarSectionHeader: View {
    let title: String

    init(_ title: String) {
        self.title = title
    }

    var body: some View {
        OverlineLabel(title)
            .padding(.leading, 6)
            .padding(.top, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Library

/// A subject in the Library: its avatar, name and counts, and a chevron that
/// folds its chats away. Clicking the row opens the subject's page.
struct ProjectSidebarRow: View {
    let project: ProjectSummary
    let isSelected: Bool
    let isExpanded: Bool
    /// A lesson is being prepared in it: a spinner instead of the counts' icon.
    let isPreparing: Bool
    /// A prepared plan is waiting for the user to check it.
    let needsApproval: Bool
    let onOpen: () -> Void
    let onToggleExpanded: () -> Void

    @State private var isHovered = false

    var body: some View {
        HStack(spacing: 0) {
            Button(action: onToggleExpanded) {
                Image(systemName: "chevron.right")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .rotationEffect(.degrees(isExpanded ? 90 : 0))
                    .frame(width: SidebarRowMetrics.leadingGutterWidth, height: 30)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(isExpanded ? "Hide this subject's chats" : "Show this subject's chats")
            .accessibilityLabel(isExpanded ? "Hide chats" : "Show chats")
            Button(action: onOpen) {
                HStack(spacing: 10) {
                    ProjectAvatarView(projectName: project.name, diameter: CognifyDesign.Metrics.sidebarAvatarDiameter)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(project.name)
                            .font(CognifyDesign.Typography.body.weight(.semibold))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                            .lineLimit(1)
                        Text(subtitle)
                            .font(CognifyDesign.Typography.meta.weight(.regular))
                            .foregroundStyle(needsApproval ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    if isPreparing {
                        ProgressView()
                            .controlSize(.small)
                            .scaleEffect(0.6)
                            .frame(width: 16, height: 16)
                            .help("A lesson is being prepared")
                    } else if needsApproval {
                        // Violet: this one needs you (the accent's job, like the unread dot).
                        Circle()
                            .fill(CognifyDesign.Palette.accent)
                            .frame(width: 6, height: 6)
                            .shadow(color: CognifyDesign.Palette.accent.opacity(0.6), radius: 3)
                            .help("A lesson plan is waiting for you to check it")
                    }
                }
                .padding(.trailing, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .frame(height: CognifyDesign.Metrics.sidebarRowHeight)
                .contentShape(SidebarRowMetrics.rowShape)
            }
            .buttonStyle(.plain)
        }
        .background(SidebarRowBackground(isSelected: isSelected, isHovered: isHovered))
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
        .animation(.spring(response: 0.3, dampingFraction: 0.85), value: isExpanded)
        .pointingHandCursorOnHover()
    }

    /// "4 chats · 6 materials", or what needs the user.
    private var subtitle: String {
        if needsApproval { return "A plan to check" }
        if isPreparing { return "Preparing a lesson…" }
        func counted(_ count: Int, _ singular: String) -> String { count == 1 ? "1 \(singular)" : "\(count) \(singular)s" }
        return "\(counted(project.chatCount, "chat")) · \(counted(project.materialCount, "material"))"
    }
}

/// "New Subject…", "New Chat in Computer Networks": a quiet row with a plus.
struct SidebarActionRow: View {
    let title: String
    let systemImageName: String
    var isIndented = false
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: systemImageName)
                    .font(.system(size: 10, weight: .bold))
                    .frame(width: 18)
                    .accessibilityHidden(true)
                Text(title)
                    .font(CognifyDesign.Typography.meta)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Spacer(minLength: 0)
            }
            .foregroundStyle(isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.tertiaryText)
            .padding(.leading, isIndented ? 32 : 18)
            .frame(height: 28)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .pointingHandCursorOnHover()
    }
}

/// A line in a section with nothing to list ("No chats yet").
struct SidebarEmptySectionText: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(CognifyDesign.Typography.meta.weight(.regular))
            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.leading, SidebarRowMetrics.leadingGutterWidth + 6)
            .padding(.trailing, 8)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Settings

/// Settings, at the bottom of the sidebar.
struct SidebarSettingsButton: View {
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            HStack(spacing: 0) {
                Color.clear.frame(width: SidebarRowMetrics.leadingGutterWidth)
                Image(systemName: "gearshape")
                    .font(.system(size: 14, weight: .medium))
                    .frame(width: SidebarRowMetrics.iconColumnWidth)
                    .padding(.trailing, 10)
                    .accessibilityHidden(true)
                Text("Settings")
                    .font(CognifyDesign.Typography.body.weight(.medium))
                Spacer(minLength: 0)
            }
            .foregroundStyle(isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
            .frame(height: SidebarRowMetrics.destinationRowHeight)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(SidebarRowMetrics.rowShape)
            .background(SidebarRowBackground(isSelected: false, isHovered: isHovered))
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
        .help("Model, voice, keys, shortcuts and permissions")
        .pointingHandCursorOnHover()
    }
}
