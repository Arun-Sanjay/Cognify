//
//  ChatRowView.swift
//  Cognify
//
//  The one chat row, used by every chat list: the compact island, the
//  expanded island's sidebar and the full app's sidebar. Two densities
//  (island and sidebar) from the same layout:
//
//    •  (avatar)  Title ............ Saturday   [thumbnail]
//               Last message, one line…
//
//  The unread dot sits left of the avatar; the thumbnail (latest screenshot)
//  takes the right edge across both lines, and the timestamp moves left of it.
//

import AppKit
import ImageIO
import SwiftUI

struct ChatRowView: View {
    enum Density {
        case island
        case sidebar
    }

    let chat: CompanionChatSummary
    let density: Density
    var isSelected = false
    let onSelect: () -> Void

    @State private var isHovered = false

    private var rowHeight: CGFloat {
        density == .island ? CognifyDesign.Metrics.islandRowHeight : CognifyDesign.Metrics.sidebarRowHeight
    }

    private var avatarDiameter: CGFloat {
        density == .island ? CognifyDesign.Metrics.islandAvatarDiameter : CognifyDesign.Metrics.sidebarAvatarDiameter
    }

    private var rowShape: RoundedRectangle {
        RoundedRectangle(cornerRadius: CognifyDesign.Metrics.rowCornerRadius, style: .continuous)
    }

    var body: some View {
        Button(action: onSelect) {
            HStack(spacing: 0) {
                unreadDotColumn
                ChatAvatarView(chat: chat, diameter: avatarDiameter)
                    .padding(.trailing, 10)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        // The name wins the space over the time; it truncates last.
                        Text(chat.displayTitle)
                            .font(density == .island ? CognifyDesign.Typography.rowTitle : CognifyDesign.Typography.body.weight(.semibold))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                            .lineLimit(1)
                            .layoutPriority(1)
                        Spacer(minLength: 4)
                        Text(ChatTimestampFormatter.rowLabel(for: chat.lastMessageAt ?? chat.updatedAt))
                            .font(CognifyDesign.Typography.meta)
                            .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                            .lineLimit(1)
                            .fixedSize()
                    }
                    Text(chat.previewText ?? "No messages yet")
                        .font(density == .island ? CognifyDesign.Typography.rowPreview : CognifyDesign.Typography.meta.weight(.regular))
                        .foregroundStyle(CognifyDesign.Palette.secondaryText)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                if let latestScreenshotPath = chat.latestScreenshotPath {
                    ScreenshotThumbnailView(imagePath: latestScreenshotPath, size: CognifyDesign.Metrics.screenshotThumbnailSize)
                        .padding(.leading, 10)
                }
            }
            .padding(.trailing, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: rowHeight)
            .contentShape(rowShape)
            .background(rowBackground)
        }
        .buttonStyle(.plain)
        .onHover { isHovered = $0 }
        .animation(.easeOut(duration: 0.12), value: isHovered)
        .pointingHandCursorOnHover()
    }

    private var unreadDotColumn: some View {
        ZStack {
            if chat.hasUnreadReply && !isSelected {
                Circle()
                    .fill(CognifyDesign.Palette.accent)
                    .frame(width: CognifyDesign.Metrics.unreadDotDiameter, height: CognifyDesign.Metrics.unreadDotDiameter)
                    .shadow(color: CognifyDesign.Palette.accent.opacity(0.6), radius: 3)
            }
        }
        .frame(width: 18)
    }

    /// A graphite capsule with its own faint rim; brighter when selected. No divider lines.
    @ViewBuilder
    private var rowBackground: some View {
        if isSelected || isHovered {
            rowShape
                .fill(isSelected ? CognifyDesign.Palette.selectedFill : CognifyDesign.Palette.hoverFill)
                .overlay(rowShape.strokeBorder(isSelected ? CognifyDesign.Palette.selectedRim : CognifyDesign.Palette.hoverRim, lineWidth: 1))
        }
    }
}

// MARK: - Avatar

/// Placeholder avatar in the Pro Black style: a black disc with a rim-lit
/// silver ring and a silver initial, like the wallpaper's lit capsules.
/// (Deliberately not HeyClicky's character art.)
struct ChatAvatarView: View {
    let chat: CompanionChatSummary
    let diameter: CGFloat

    private var initial: String {
        chat.displayTitle.first(where: { $0.isLetter || $0.isNumber }).map { String($0).uppercased() } ?? "•"
    }

    var body: some View {
        Circle()
            .fill(RadialGradient(
                colors: [Color(hex: 0x2A2B30), Color(hex: 0x0B0B0D)],
                center: UnitPoint(x: 0.3, y: 0.25),
                startRadius: 0,
                endRadius: diameter * 0.75
            ))
            .overlay(
                Text(initial)
                    .font(.system(size: diameter * 0.42, weight: .semibold, design: .rounded))
                    .foregroundStyle(CognifyDesign.Palette.silver)
            )
            .rimLit(Circle())
            .frame(width: diameter, height: diameter)
    }
}

// MARK: - Screenshot Thumbnail

struct ScreenshotThumbnailView: View {
    let imagePath: String
    let size: CGSize

    @State private var thumbnailImage: NSImage?

    var body: some View {
        ZStack {
            if let thumbnailImage {
                Image(nsImage: thumbnailImage)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
            } else {
                CognifyDesign.Palette.hoverFill
            }
        }
        .frame(width: size.width, height: size.height)
        .clipShape(RoundedRectangle(cornerRadius: CognifyDesign.Metrics.screenshotThumbnailCornerRadius, style: .continuous))
        .rimLit(RoundedRectangle(cornerRadius: CognifyDesign.Metrics.screenshotThumbnailCornerRadius, style: .continuous), intensity: 0.6)
        .task(id: imagePath) {
            thumbnailImage = await ScreenshotThumbnailCache.shared.thumbnail(forImageAt: imagePath, maximumPixelSize: 160)
        }
    }
}

/// Downsampled screenshot thumbnails, cached by path. The cache lives on the
/// main actor; only the JPEG decoding runs in the background.
final class ScreenshotThumbnailCache {
    static let shared = ScreenshotThumbnailCache()
    private let cache = NSCache<NSString, NSImage>()

    func thumbnail(forImageAt imagePath: String, maximumPixelSize: Int) async -> NSImage? {
        let cacheKey = "\(imagePath)#\(maximumPixelSize)" as NSString
        if let cachedImage = cache.object(forKey: cacheKey) { return cachedImage }
        let decodedCGImage = await Task.detached(priority: .utility) {
            Self.decodeThumbnail(imagePath: imagePath, maximumPixelSize: maximumPixelSize)
        }.value
        guard let decodedCGImage else { return nil }
        let thumbnailImage = NSImage(cgImage: decodedCGImage, size: NSSize(width: decodedCGImage.width, height: decodedCGImage.height))
        cache.setObject(thumbnailImage, forKey: cacheKey)
        return thumbnailImage
    }

    nonisolated private static func decodeThumbnail(imagePath: String, maximumPixelSize: Int) -> CGImage? {
        guard let imageSource = CGImageSourceCreateWithURL(URL(fileURLWithPath: imagePath) as CFURL, nil) else { return nil }
        return CGImageSourceCreateThumbnailAtIndex(imageSource, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: maximumPixelSize,
            kCGImageSourceCreateThumbnailWithTransform: true,
        ] as CFDictionary)
    }
}

// MARK: - Timestamps

enum ChatTimestampFormatter {
    private static let fractionalSecondsParser: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    private static let wholeSecondsParser = ISO8601DateFormatter()

    static func date(fromISO8601 timestamp: String) -> Date? {
        fractionalSecondsParser.date(from: timestamp) ?? wholeSecondsParser.date(from: timestamp)
    }

    /// Like the reference: "12:12 PM" today, "Yesterday", a weekday within the week, else "Oct 3".
    static func rowLabel(for timestamp: String) -> String {
        guard let date = date(fromISO8601: timestamp) else { return "" }
        let calendar = Calendar.current
        if calendar.isDateInToday(date) {
            return date.formatted(date: .omitted, time: .shortened)
        }
        if calendar.isDateInYesterday(date) {
            return "Yesterday"
        }
        if let daysAgo = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: Date())).day,
           daysAgo < 7 {
            return date.formatted(.dateTime.weekday(.wide))
        }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }
}
