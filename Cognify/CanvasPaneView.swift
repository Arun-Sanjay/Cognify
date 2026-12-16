//
//  CanvasPaneView.swift
//  Cognify
//
//  A board or screenshot canvas with its tool palette, in the full window's
//  right pane and the expanded island (Phase 5). The drawing itself is
//  Excalidraw in a web view (CanvasWebView.swift); everything around it is
//  Cognify's own chrome. The live layer over the screen has its own toolbar
//  (LiveCanvasOverlayController.swift), built from the same pieces.
//
//  The palette is Liquid Glass (Cognify Phase 1): glass is for controls
//  that float over content, and a drawing palette is the textbook case
//  (spec, "Liquid Glass"; Apple, "Applying Liquid Glass to custom views").
//  Following Apple's guidance:
//  - one `GlassEffectContainer(spacing: 12)` holds every glass shape, so
//    they sample the same background and can blend into each other;
//  - few shapes: the tools, the pen colours, history (undo, redo, fit,
//    more) and close; the buttons inside a group are plain, never glass on
//    glass;
//  - `glassEffectID`s let the shapes morph: the pen colours flow out of the
//    tools (to their left, into a slot that keeps its width, so no button
//    moves) while a tool that draws is picked (pen, box, circle, arrow,
//    text) and back in for select and the eraser, where a colour has
//    nothing to apply to (a colour only ever applied to what's drawn next);
//  - close is a `.glass` button.
//  The selected tool is the one Violet thing in the palette (the accent
//  marks selection), and slides between tools as the selection changes.
//
//  ImageRenderer can't draw Liquid Glass, so snapshots pass
//  `drawsGlassAsFlatStandIn` to see the layout with flat fills instead.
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

    /// Tools whose strokes take the pen colour. Picking a colour sets the
    /// colour of what's drawn next (Excalidraw's currentItemStrokeColor), so
    /// select and the eraser have no use for one.
    static func drawsWithColor(_ toolName: String) -> Bool {
        ["freedraw", "rectangle", "ellipse", "arrow", "text"].contains(toolName)
    }
}

/// Pen colors, as stored. A dark board shows them inverted (that's how
/// Excalidraw's dark theme works), so the first reads as light there.
struct CanvasColorChoice: Identifiable {
    let hexColor: String
    let swatchColor: Color
    let helpText: String
    var id: String { hexColor }

    static func choices(forDarkBoard isDarkBoard: Bool) -> [CanvasColorChoice] {
        // On a board, the colours Claude draws in (bridge/src/canvasStyle.ts), so a student's marks belong to the drawing.
        if isDarkBoard {
            return [
                CanvasColorChoice(hexColor: "#1e1e1e", swatchColor: Color(hex: 0xE6E6E6), helpText: "White"),
                CanvasColorChoice(hexColor: "#a062ff", swatchColor: CognifyDesign.Palette.spectrumViolet, helpText: "Violet"),
                CanvasColorChoice(hexColor: "#3367d4", swatchColor: Color(hex: 0x6C9CFF), helpText: "Blue"),
                CanvasColorChoice(hexColor: "#9f3c00", swatchColor: Color(hex: 0xFA9F68), helpText: "Orange"),
                CanvasColorChoice(hexColor: "#fe5656", swatchColor: CognifyDesign.Palette.wrong, helpText: "Red"),
            ]
        }
        return [
            CanvasColorChoice(hexColor: "#1e1e1e", swatchColor: Color(hex: 0x1E1E1E), helpText: "Black"),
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
    /// The pane is small (the island): fewer labels, no pen colours.
    var isCompact = false

    @StateObject private var surfaceHolder = CanvasSurfaceHolder()

    var body: some View {
        let canvasShape = RoundedRectangle(cornerRadius: CognifyDesign.Metrics.rowCornerRadius + 2, style: .continuous)
        VStack(spacing: 8) {
            toolbar
            ZStack(alignment: .bottom) {
                CanvasWebViewRepresentable(controller: surfaceHolder.controller)
                    .clipShape(canvasShape)
                    .overlay(canvasShape.strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
                if let noticeText = canvasSession.noticeText {
                    CanvasNoticeCapsule(text: noticeText)
                        .padding(.bottom, 12)
                        .transition(.opacity)
                }
            }
        }
        .animation(.easeOut(duration: 0.2), value: canvasSession.noticeText)
        .onAppear { canvasSession.register(surfaceHolder.controller, as: surfaceKind) }
        .onDisappear { canvasSession.unregister(surfaceKind, controller: surfaceHolder.controller) }
    }

    /// The title, then the palette. The title truncates first (its ideal
    /// width here is its 60 pt minimum, so `ViewThatFits` keeps this layout
    /// while that much is left); in a pane too narrow even for that, the
    /// title gives way. The palette is as wide with the pen colours folded
    /// away as with them out, so picking a tool never flips the layout.
    private var toolbar: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                if let canvas = canvasSession.activeCanvas {
                    CanvasTitleLabel(
                        title: canvas.title,
                        isScreenshot: canvas.background.kind == "screenshot",
                        maximumWidth: isCompact ? 120 : 220
                    )
                    .frame(minWidth: 60, idealWidth: 60, alignment: .leading)
                }
                Spacer(minLength: 4)
                toolPalette
            }
            HStack(spacing: 0) {
                Spacer(minLength: 0)
                toolPalette
            }
        }
        .frame(height: CanvasToolPalette.height)
    }

    private var toolPalette: some View {
        CanvasToolPalette(
                activeToolName: canvasSession.activeTool,
                selectedStrokeColorHex: canvasSession.selectedStrokeColor,
                isDarkBoard: canvasSession.activeCanvas?.theme == "dark",
                offersColors: !isCompact,
                actions: CanvasToolPaletteActions(
                    selectTool: { toolName in canvasSession.setTool(toolName) },
                    selectStrokeColor: { hexColor in canvasSession.setStrokeColor(hexColor) },
                    undo: { canvasSession.undo(on: surfaceKind) },
                    redo: { canvasSession.redo(on: surfaceKind) },
                    fitDrawing: { canvasSession.fitContent(on: surfaceKind) },
                    sendToObsidian: { canvasSession.exportToObsidian() },
                    clear: { everything in canvasSession.clear(everything: everything, on: surfaceKind) },
                    close: { canvasSession.closeCanvas() }
                )
            )
    }
}

/// The canvas's kind and title, left of the palette.
struct CanvasTitleLabel: View {
    let title: String
    let isScreenshot: Bool
    let maximumWidth: CGFloat

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: isScreenshot ? "photo" : "scribble.variable")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
            Text(title)
                .font(CognifyDesign.Typography.islandLabel)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(1)
                .frame(maxWidth: maximumWidth, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A short message over the canvas ("Sent to Obsidian"): solid ink, so it reads over any drawing.
struct CanvasNoticeCapsule: View {
    let text: String

    var body: some View {
        Text(text)
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(CognifyDesign.Palette.primaryText)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(Capsule().fill(CognifyDesign.Palette.surface2))
            .overlay(Capsule().strokeBorder(CognifyDesign.Palette.strongHairline, lineWidth: 1))
            .shadow(color: .black.opacity(0.3), radius: 8, y: 3)
    }
}

// MARK: - Tool Palette

/// What the palette's controls do (the pane passes the canvas session's).
struct CanvasToolPaletteActions {
    var selectTool: (String) -> Void
    var selectStrokeColor: (String) -> Void
    var undo: () -> Void
    var redo: () -> Void
    var fitDrawing: () -> Void
    var sendToObsidian: () -> Void
    /// `true`: everything, Claude's drawing too; `false`: only the user's.
    var clear: (_ everything: Bool) -> Void
    var close: () -> Void
}

/// The canvas tool palette, on Liquid Glass: tools, pen colours (while a
/// tool that draws is picked), history and more, close. From plain values,
/// so snapshots can draw it.
struct CanvasToolPalette: View {
    let activeToolName: String
    let selectedStrokeColorHex: String
    let isDarkBoard: Bool
    /// The full window offers pen colours; the island's pane is too narrow.
    let offersColors: Bool
    let actions: CanvasToolPaletteActions
    /// Snapshots only: flat fills where the glass would be (ImageRenderer
    /// draws nothing at all for Liquid Glass, not even what's on it).
    var drawsGlassAsFlatStandIn = false

    /// Apple's guidance for a glass container: shapes this close blend.
    /// The groups sit exactly this far apart, so they read as separate
    /// shapes at rest and flow into each other as they appear and go.
    static let glassSpacing: CGFloat = 12
    static let height: CGFloat = 32

    @Namespace private var glassNamespace

    private var showsColors: Bool {
        offersColors && CanvasToolChoice.drawsWithColor(activeToolName)
    }

    /// The colours sit left of the tools in a slot that keeps its width while
    /// they're folded away, so no button ever moves. Excalidraw goes back to
    /// select after every box, circle, arrow or text on a board, so the
    /// colours come and go with each shape; to the right of the tools in this
    /// right-aligned bar they pushed the tools about 148 pt sideways each
    /// time, from under the pointer (a quick second click on Box landed on a
    /// swatch). Reserving the width also keeps the pane's toolbar from
    /// trading the canvas title for the colours (`ViewThatFits`) on every shape.
    var body: some View {
        GlassEffectContainer(spacing: Self.glassSpacing) {
            HStack(spacing: Self.glassSpacing) {
                if offersColors {
                    ZStack(alignment: .trailing) {
                        colorSwatches
                            .hidden()
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                        if showsColors {
                            colorGroup
                        }
                    }
                }
                toolGroup
                historyGroup
                closeButton
            }
        }
        .animation(CognifyDesign.Motion.islandOpen, value: showsColors)
        .animation(.spring(response: 0.3, dampingFraction: 0.82), value: activeToolName)
    }

    private var toolGroup: some View {
        HStack(spacing: 0) {
            ForEach(CanvasToolChoice.all) { toolChoice in
                CanvasToolbarButton(
                    systemImageName: toolChoice.systemImageName,
                    helpText: toolChoice.helpText,
                    isSelected: activeToolName == toolChoice.toolName,
                    selectionNamespace: glassNamespace
                ) { actions.selectTool(toolChoice.toolName) }
            }
        }
        .padding(3)
        .canvasPaletteGlass(id: "tools", namespace: glassNamespace, drawsFlatStandIn: drawsGlassAsFlatStandIn)
    }

    private var colorGroup: some View {
        colorSwatches
            .canvasPaletteGlass(id: "colors", namespace: glassNamespace, drawsFlatStandIn: drawsGlassAsFlatStandIn)
    }

    /// The swatches without their glass: also the hidden placeholder that
    /// holds their place while they're folded away.
    private var colorSwatches: some View {
        HStack(spacing: 5) {
            ForEach(CanvasColorChoice.choices(forDarkBoard: isDarkBoard)) { colorChoice in
                CanvasColorSwatchButton(
                    colorChoice: colorChoice,
                    isSelected: selectedStrokeColorHex == colorChoice.hexColor
                ) { actions.selectStrokeColor(colorChoice.hexColor) }
            }
        }
        .padding(.horizontal, 8)
        .frame(height: Self.height)
    }

    private var historyGroup: some View {
        HStack(spacing: 0) {
            CanvasToolbarButton(systemImageName: "arrow.uturn.backward", helpText: "Undo", action: actions.undo)
            CanvasToolbarButton(systemImageName: "arrow.uturn.forward", helpText: "Redo", action: actions.redo)
            CanvasToolbarButton(systemImageName: "arrow.up.left.and.down.right.magnifyingglass", helpText: "Fit the drawing", action: actions.fitDrawing)
            if drawsGlassAsFlatStandIn {
                // The menu is AppKit's (it draws as a "prohibited" box offscreen): just its label.
                moreMenuLabel
            } else {
                Menu {
                    Button("Send to Obsidian", action: actions.sendToObsidian)
                    Divider()
                    Button("Clear my drawings") { actions.clear(false) }
                    Button("Clear everything") { actions.clear(true) }
                } label: {
                    moreMenuLabel
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .help("More")
                .accessibilityLabel("More")
            }
        }
        .padding(3)
        .canvasPaletteGlass(id: "history", namespace: glassNamespace, drawsFlatStandIn: drawsGlassAsFlatStandIn)
    }

    private var moreMenuLabel: some View {
        Image(systemName: "ellipsis")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(CognifyDesign.Palette.secondaryText)
            .frame(width: CanvasToolbarButton.width, height: CanvasToolbarButton.height)
            .contentShape(Rectangle())
    }

    @ViewBuilder
    private var closeButton: some View {
        let closeLabel = Image(systemName: "xmark")
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(CognifyDesign.Palette.primaryText)
            .frame(width: 16, height: 16)
        if drawsGlassAsFlatStandIn {
            Button(action: actions.close) {
                closeLabel
                    .frame(width: Self.height, height: Self.height)
                    .background(Circle().fill(CanvasPaletteGlassStandIn.fill))
                    .overlay(Circle().strokeBorder(CanvasPaletteGlassStandIn.rim, lineWidth: 1))
            }
            .buttonStyle(.plain)
        } else {
            Button(action: actions.close) { closeLabel }
                .buttonStyle(.glass)
                .buttonBorderShape(.circle)
                .glassEffectID("close", in: glassNamespace)
                .help("Close the canvas (Esc)")
                .accessibilityLabel("Close the canvas")
                .pointingHandCursorOnHover()
        }
    }
}

/// How snapshots draw a glass shape: about what dark glass on ink looks like.
enum CanvasPaletteGlassStandIn {
    static let fill = Color.white.opacity(0.08)
    static let rim = CognifyDesign.Palette.strongHairline
}

extension View {
    /// One capsule of the palette's glass, with its ID for morphs; or, for
    /// snapshots, a flat stand-in.
    @ViewBuilder
    func canvasPaletteGlass(id glassID: String, namespace: Namespace.ID, glass: Glass = .regular, drawsFlatStandIn: Bool) -> some View {
        if drawsFlatStandIn {
            background(Capsule().fill(CanvasPaletteGlassStandIn.fill))
                .overlay(Capsule().strokeBorder(CanvasPaletteGlassStandIn.rim, lineWidth: 1))
        } else {
            glassEffect(glass, in: Capsule())
                .glassEffectID(glassID, in: namespace)
        }
    }
}

/// A plain button inside a glass group (never glass on glass). Selected:
/// ink on a Violet capsule, which slides to the next selection when the
/// buttons share a `selectionNamespace`. Hover lifts the icon to full white.
struct CanvasToolbarButton: View {
    let systemImageName: String
    let helpText: String
    var isSelected = false
    var selectionNamespace: Namespace.ID? = nil
    let action: () -> Void

    /// The old toolbar's size, so the glass palette is hardly wider than it was.
    static let width: CGFloat = 26
    static let height: CGFloat = 26

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImageName)
                .font(.system(size: 12, weight: isSelected ? .semibold : .medium))
                .foregroundStyle(iconColor)
                .frame(width: Self.width, height: Self.height)
                .background { selectionBackground }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .help(helpText)
        .accessibilityLabel(helpText)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .pointingHandCursorOnHover()
    }

    private var iconColor: Color {
        if isSelected { return CognifyDesign.Palette.textOnAccent }
        return isHovered ? CognifyDesign.Palette.primaryText : CognifyDesign.Palette.secondaryText
    }

    @ViewBuilder
    private var selectionBackground: some View {
        if isSelected {
            if let selectionNamespace {
                Capsule()
                    .fill(CognifyDesign.Palette.accent)
                    .matchedGeometryEffect(id: "selectedCanvasTool", in: selectionNamespace)
            } else {
                Capsule().fill(CognifyDesign.Palette.accent)
            }
        } else if isHovered {
            Capsule().fill(CognifyDesign.Palette.hoverFill)
        }
    }
}

/// One pen colour: a swatch, ringed when it's the one in use.
struct CanvasColorSwatchButton: View {
    let colorChoice: CanvasColorChoice
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Circle()
                .fill(colorChoice.swatchColor)
                .frame(width: 14, height: 14)
                .overlay(Circle().strokeBorder(Color.white.opacity(0.18), lineWidth: 1))
                // The ring sits outside the swatch, so the colour itself stays whole.
                .overlay(Circle().strokeBorder(CognifyDesign.Palette.primaryText.opacity(isSelected ? 0.95 : 0), lineWidth: 1.5).padding(-3.5))
                .frame(width: 20, height: 20)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .help(colorChoice.helpText)
        .accessibilityLabel("\(colorChoice.helpText) pen")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        .pointingHandCursorOnHover()
    }
}
