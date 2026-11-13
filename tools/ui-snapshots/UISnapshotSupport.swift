//
//  UISnapshotSupport.swift
//  cognify-ui-snapshots
//
//  What a snapshot case is, plus small helpers the cases share: labels under
//  frames, a mock desktop for the screen-edge glow, and the edge-glow
//  shader library compiled by run.sh. See README.md.
//

import SwiftUI

/// One picture: `<name>.png`, `size` points drawn at 2x.
///
/// Names are lowercase with dashes and start with their file's area
/// (`foundation-`, `island-`, `window-`, `surface-`), so the output folder
/// sorts by area and no two files clash.
struct UISnapshotCase {
    let name: String
    let size: CGSize
    let background: UISnapshotBackground
    let view: AnyView

    init<Content: View>(_ name: String, size: CGSize, background: UISnapshotBackground = .window, @ViewBuilder content: () -> Content) {
        self.name = name
        self.size = size
        self.background = background
        self.view = AnyView(content())
    }
}

/// What a case is drawn on.
enum UISnapshotBackground {
    /// The full window's ink (#0B0B0F).
    case window
    /// The island's black (#000000).
    case islandBlack
    /// Nothing: the PNG keeps its transparency.
    case transparent

    var color: Color {
        switch self {
        case .window: CognifyDesign.Palette.windowBackground
        case .islandBlack: CognifyDesign.Palette.notchBlack
        case .transparent: .clear
        }
    }
}

/// Shader libraries for offscreen rendering. In the app, SwiftUI finds
/// shaders in the bundle's default.metallib; this program has no bundle,
/// so run.sh compiles Cognify/EdgeGlow.metal and passes the file's path.
enum UISnapshotShaderLibraries {
    static let edgeGlowLibraryEnvironmentKey = "COGNIFY_SNAPSHOT_SHADER_LIBRARY"

    /// Nil when run.sh couldn't compile the shader (no Metal toolchain).
    static let edgeGlow: ShaderLibrary? = {
        guard let libraryPath = ProcessInfo.processInfo.environment[edgeGlowLibraryEnvironmentKey],
              FileManager.default.fileExists(atPath: libraryPath) else { return nil }
        return ShaderLibrary(url: URL(fileURLWithPath: libraryPath))
    }()
}

// MARK: - Layout Helpers

/// A frame with a small caption under it ("t = 0.6 s", "level 0.8").
struct SnapshotLabeled<Content: View>: View {
    let caption: String
    let content: Content

    init(_ caption: String, @ViewBuilder content: () -> Content) {
        self.caption = caption
        self.content = content()
    }

    var body: some View {
        VStack(spacing: 10) {
            content
            Text(caption)
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
        }
    }
}

/// A row title inside a case.
struct SnapshotSectionTitle: View {
    let title: String

    init(_ title: String) {
        self.title = title
    }

    var body: some View {
        Text(title)
            .font(CognifyDesign.Typography.rowTitle)
            .foregroundStyle(CognifyDesign.Palette.secondaryText)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Shown in place of something that couldn't be drawn, saying why.
struct SnapshotUnavailableNote: View {
    let reason: String

    var body: some View {
        Text(reason)
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(CognifyDesign.Palette.wrong)
            .padding(20)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(CognifyDesign.Palette.windowBackground)
    }
}

// MARK: - Mock Desktop

/// A stand-in MacBook desktop (14", 1512 × 982 points) to judge the
/// screen-edge glow over: a wallpaper, a light window and a dark one, a Dock.
/// Draw `SnapshotMockMenuBar` over the glow: the real menu bar sits above it.
struct SnapshotMockDesktop: View {
    static let screenSize = CGSize(width: 1512, height: 982)

    var body: some View {
        ZStack(alignment: .topLeading) {
            LinearGradient(
                colors: [Color(hex: 0x24304F), Color(hex: 0x3A2C52), Color(hex: 0x121624)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            mockWindow(isLight: true)
                .frame(width: 600, height: 420)
                .offset(x: 110, y: 120)
            mockWindow(isLight: false)
                .frame(width: 560, height: 400)
                .offset(x: 820, y: 360)
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(Color.white.opacity(0.16))
                .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Color.white.opacity(0.22), lineWidth: 1))
                .frame(width: 640, height: 66)
                .offset(x: (Self.screenSize.width - 640) / 2, y: Self.screenSize.height - 66 - 8)
        }
        .frame(width: Self.screenSize.width, height: Self.screenSize.height, alignment: .topLeading)
        .clipped()
    }

    private func mockWindow(isLight: Bool) -> some View {
        let textColor = isLight ? Color.black.opacity(0.75) : Color.white.opacity(0.8)
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 7) {
                ForEach([0xFF5F57, 0xFEBC2E, 0x28C840], id: \.self) { trafficLightColor in
                    Circle().fill(Color(hex: UInt32(trafficLightColor))).frame(width: 12, height: 12)
                }
            }
            .padding(.bottom, 8)
            Text(isLight ? "Chapter 4: Quadratic equations" : "notes.md")
                .font(.system(size: 20, weight: .semibold))
            ForEach(0..<7, id: \.self) { lineIndex in
                Text("The roots of ax² + bx + c = 0 come from the discriminant, b² − 4ac.")
                    .font(.system(size: 13))
                    .opacity(lineIndex == 3 ? 0.5 : 1)
            }
            Spacer()
        }
        .foregroundStyle(textColor)
        .padding(18)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(isLight ? Color(hex: 0xF4F4F6) : Color(hex: 0x1E1E22)))
        .shadow(color: .black.opacity(0.35), radius: 24, y: 10)
    }
}

/// A clear macOS 26 menu bar with the notch, drawn over the glow.
struct SnapshotMockMenuBar: View {
    var body: some View {
        ZStack(alignment: .top) {
            HStack(spacing: 22) {
                Image(systemName: "applelogo").font(.system(size: 15, weight: .medium))
                Text("Preview").font(.system(size: 13, weight: .bold))
                ForEach(["File", "Edit", "View", "Go", "Window", "Help"], id: \.self) { menuTitle in
                    Text(menuTitle).font(.system(size: 13))
                }
                Spacer()
                Text("Fri 13 Nov  9:41").font(.system(size: 13, weight: .medium))
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 22)
            .frame(height: CognifyDesign.Metrics.fallbackMenuBarHeight)
            // The hardware notch: always black, whatever is drawn under it.
            UnevenRoundedRectangle(bottomLeadingRadius: 10, bottomTrailingRadius: 10, style: .continuous)
                .fill(Color.black)
                .frame(width: CognifyDesign.Metrics.fallbackNotchWidth, height: CognifyDesign.Metrics.fallbackMenuBarHeight)
        }
        .frame(width: SnapshotMockDesktop.screenSize.width, height: SnapshotMockDesktop.screenSize.height, alignment: .top)
    }
}
