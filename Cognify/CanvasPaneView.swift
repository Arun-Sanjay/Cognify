//
//  CanvasPaneView.swift
//  Cognify
//
//  A board or screenshot canvas with its toolbar, in the full window's right
//  pane and the expanded island (Phase 5). The drawing itself is Excalidraw
//  in a web view (CanvasWebView.swift); everything around it is Cognify's own
//  Pro Black chrome. The live layer over the screen has its own toolbar
//  (LiveCanvasOverlayController.swift).
//

import SwiftUI

/// Keeps one web view per pane across SwiftUI updates.
@MainActor
final class CanvasSurfaceHolder: ObservableObject {
    let controller = CanvasWebViewController(isTransparent: false)
}

/// The essentials, Excalidraw-like: select, pen, shapes, arrow, text, eraser.
struct CanvasToolChoice: Identifiable {
    let toolName: String
    let systemImageName: String
    let helpText: String
    var id: String { toolName }

    static let all: [CanvasToolChoice] = [
        CanvasToolChoice(toolName: "selection", systemImageName: "cursorarrow", helpText: "Select and move (V)"),
        CanvasToolChoice(toolName: "freedraw", systemImageName: "pencil.tip", helpText: "Pen (P)"),
        CanvasToolChoice(toolName: "rectangle", systemImageName: "rectangle", helpText: "Box (R)"),
        CanvasToolChoice(toolName: "ellipse", systemImageName: "circle", helpText: "Circle (O)"),
        CanvasToolChoice(toolName: "arrow", systemImageName: "arrow.up.right", helpText: "Arrow (A)"),
        CanvasToolChoice(toolName: "text", systemImageName: "textformat", helpText: "Text (T)"),
        CanvasToolChoice(toolName: "eraser", systemImageName: "eraser", helpText: "Eraser (E)"),
    ]
}

/// Pen colors, as stored. A dark board shows them inverted (that's how
/// Excalidraw's dark theme works), so the first reads as light there.
struct CanvasColorChoice: Identifiable {
    let hexColor: String
    let swatchColor: Color
    let helpText: String
    var id: String { hexColor }

    static func choices(forDarkBoard isDarkBoard: Bool) -> [CanvasColorChoice] {
        [
            CanvasColorChoice(hexColor: "#1e1e1e", swatchColor: isDarkBoard ? Color(hex: 0xE6E6E6) : Color(hex: 0x1E1E1E), helpText: isDarkBoard ? "White" : "Black"),
            CanvasColorChoice(hexColor: "#e03131", swatchColor: Color(hex: 0xE03131), helpText: "Red"),
            CanvasColorChoice(hexColor: "#1971c2", swatchColor: Color(hex: 0x4DABF7), helpText: "Blue"),
            CanvasColorChoice(hexColor: "#2f9e44", swatchColor: Color(hex: 0x51CF66), helpText: "Green"),
            CanvasColorChoice(hexColor: "#f08c00", swatchColor: Color(hex: 0xFFA94D), helpText: "Orange"),
        ]
    }
}

struct CanvasPaneView: View {
    @ObservedObject var canvasSession: CanvasSession
    let surfaceKind: CanvasSession.SurfaceKind
    /// The pane is small (the island): fewer labels.
    var isCompact = false

    @StateObject private var surfaceHolder = CanvasSurfaceHolder()

    var body: some View {
        let canvasShape = RoundedRectangle(cornerRadius: CognifyDesign.Metrics.rowCornerRadius + 2, style: .continuous)
        VStack(spacing: 8) {
            toolbar
            ZStack(alignment: .bottom) {
                CanvasWebViewRepresentable(controller: surfaceHolder.controller)
                    .clipShape(canvasShape)
                    .overlay(canvasShape.strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
                if let noticeText = canvasSession.noticeText {
                    Text(noticeText)
                        .font(CognifyDesign.Typography.body)
                        .foregroundStyle(CognifyDesign.Palette.primaryText)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Capsule().fill(Color.black.opacity(0.8)))
                        .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))
                        .padding(.bottom, 12)
                        .transition(.opacity)
                }
            }
        }
        .animation(.easeOut(duration: 0.2), value: canvasSession.noticeText)
        .onAppear { canvasSession.register(surfaceHolder.controller, as: surfaceKind) }
        .onDisappear { canvasSession.unregister(surfaceKind, controller: surfaceHolder.controller) }
    }

    private var toolbar: some View {
        HStack(spacing: 6) {
            if let canvas = canvasSession.activeCanvas {
                Image(systemName: canvas.background.kind == "screenshot" ? "photo" : "scribble.variable")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                Text(canvas.title)
                    .font(CognifyDesign.Typography.islandLabel)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                    .lineLimit(1)
                    .frame(maxWidth: isCompact ? 120 : 220, alignment: .leading)
            }
            Spacer(minLength: 4)
            HStack(spacing: 2) {
                ForEach(CanvasToolChoice.all) { toolChoice in
                    CanvasToolbarButton(
                        systemImageName: toolChoice.systemImageName,
                        helpText: toolChoice.helpText,
                        isSelected: canvasSession.activeTool == toolChoice.toolName
                    ) { canvasSession.setTool(toolChoice.toolName) }
                }
            }
            .padding(2)
            .background(Capsule().fill(CognifyDesign.Palette.hoverFill))
            .overlay(Capsule().strokeBorder(CognifyDesign.Palette.hoverRim, lineWidth: 1))

            if !isCompact {
                HStack(spacing: 5) {
                    ForEach(CanvasColorChoice.choices(forDarkBoard: canvasSession.activeCanvas?.theme == "dark")) { colorChoice in
                        Button(action: { canvasSession.setStrokeColor(colorChoice.hexColor) }) {
                            Circle()
                                .fill(colorChoice.swatchColor)
                                .frame(width: 13, height: 13)
                                .overlay(Circle().strokeBorder(Color.white.opacity(canvasSession.selectedStrokeColor == colorChoice.hexColor ? 0.9 : 0.15), lineWidth: canvasSession.selectedStrokeColor == colorChoice.hexColor ? 2 : 1))
                        }
                        .buttonStyle(.plain)
                        .help(colorChoice.helpText)
                        .pointingHandCursorOnHover()
                    }
                }
                .padding(.horizontal, 4)
            }

            CanvasToolbarButton(systemImageName: "arrow.uturn.backward", helpText: "Undo") { canvasSession.undo(on: surfaceKind) }
            CanvasToolbarButton(systemImageName: "arrow.uturn.forward", helpText: "Redo") { canvasSession.redo(on: surfaceKind) }
            CanvasToolbarButton(systemImageName: "arrow.up.left.and.down.right.magnifyingglass", helpText: "Fit the drawing") { canvasSession.fitContent(on: surfaceKind) }
            Menu {
                Button("Send to Obsidian") { canvasSession.exportToObsidian() }
                Divider()
                Button("Clear my drawings") { canvasSession.clear(everything: false, on: surfaceKind) }
                Button("Clear everything") { canvasSession.clear(everything: true, on: surfaceKind) }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .frame(width: 24, height: 24)
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            .help("More")
            CanvasToolbarButton(systemImageName: "xmark", helpText: "Close the canvas (Esc)") { canvasSession.closeCanvas() }
        }
        .frame(height: 30)
    }
}

struct CanvasToolbarButton: View {
    let systemImageName: String
    let helpText: String
    var isSelected = false
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImageName)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(isSelected || isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText)
                .frame(width: 26, height: 24)
                .background(Capsule().fill(isSelected ? CognifyDesign.Palette.selectedFill : Color.clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help(helpText)
        .pointingHandCursorOnHover()
    }
}
