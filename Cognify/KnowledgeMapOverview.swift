//
//  KnowledgeMapOverview.swift
//  Cognify
//
//  The whole map at once: strands down the side (foundations at the top),
//  class bands across, every skill a dot in its strand's row and its class's
//  column. Mastered dots glow Mint, ready-to-learn ones pulse Violet, gaps
//  are Amber (each row says how many and from which class), unknown ones
//  are dim, a review that's due is a hollow Mint ring, and a goal of the
//  route is a diamond. Prerequisite lines are drawn faintly; pointing at a
//  skill (or moving to it with the arrow keys) lights its own lines, rings
//  its cluster and names it. Clicking opens its cluster.
//
//  Drawn in a few layers, not 400 views: one Canvas for everything that
//  holds still (lines, cluster tracks, dots, the Mint glow under one blur),
//  one for the Violet pulse (the only thing that moves: a timeline paused
//  when nothing is ready, under Reduce Motion, and while the window isn't
//  active), and one on top for the pointer's highlight, so hovering redraws
//  only that. The strand names are text views beside them.
//

import SwiftUI

struct KnowledgeMapOverview: View {
    let map: KnowledgeMapContent
    /// While searching: the skills that match (the rest dim). Nil otherwise.
    var searchMatchIDs: Set<String>?
    /// A skill drawn as pointed at (snapshots; the app follows the pointer).
    var highlightedSkillID: String?
    var fixedTime: TimeInterval?
    var reduceMotion: Bool?
    let onOpenSkill: (String) -> Void
    let onShowList: () -> Void

    var body: some View {
        KnowledgeMapHeightForWidthLayout(heightForWidth: { width in
            KnowledgeMapOverviewLayout(map: map, width: width).size.height
        }) {
            GeometryReader { proxy in
                let layout = KnowledgeMapOverviewLayout(map: map, width: proxy.size.width)
                ZStack(alignment: .topLeading) {
                    KnowledgeMapOverviewBackdrop(map: map, layout: layout)
                    KnowledgeMapOverviewCanvas(map: map, layout: layout, searchMatchIDs: searchMatchIDs)
                    KnowledgeMapReadyPulseLayer(
                        dots: layout.dots
                            .filter { map.state(ofSkillID: $0.skillID) == .readyToLearn && (searchMatchIDs?.contains($0.skillID) ?? true) }
                            .map { KnowledgeMapReadyPulseLayer.Dot(center: $0.center, isGoal: map.isGoal($0.skillID)) },
                        size: layout.size,
                        fixedTime: fixedTime,
                        reduceMotion: reduceMotion
                    )
                    KnowledgeMapOverviewInteractionLayer(
                        map: map,
                        layout: layout,
                        initialHighlightedSkillID: highlightedSkillID,
                        onOpenSkill: onOpenSkill,
                        onShowList: onShowList
                    )
                }
                .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
            }
        }
    }
}

// MARK: - Backdrop: bands, rows, names

/// The grid under the dots: band titles at the top (and the bottom of a
/// tall map), faint alternate band shading, row separators, and each
/// strand's name with its gap line. The names are the map's VoiceOver
/// rows ("Algebra: 20 skills. 4 mastered, 3 gaps…"); the band titles are
/// for the eye only.
private struct KnowledgeMapOverviewBackdrop: View {
    let map: KnowledgeMapContent
    let layout: KnowledgeMapOverviewLayout

    var body: some View {
        ZStack(alignment: .topLeading) {
            Canvas { context, size in
                let bottom = layout.footerTop ?? size.height
                for band in layout.bands where band.band.index % 2 == 1 {
                    let shading = CGRect(x: band.minX, y: 0, width: band.width, height: bottom)
                    context.fill(Path(roundedRect: shading, cornerRadius: 6), with: .color(Color.white.opacity(0.022)))
                }
                for row in layout.rows.dropFirst() {
                    var separator = Path()
                    separator.move(to: CGPoint(x: 0, y: row.frame.minY))
                    separator.addLine(to: CGPoint(x: size.width, y: row.frame.minY))
                    context.stroke(separator, with: .color(Color.white.opacity(0.05)), lineWidth: 0.5)
                }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)

            bandTitles(top: 0)
            if let footerTop = layout.footerTop {
                bandTitles(top: footerTop)
            }

            ForEach(layout.rows, id: \.strandID) { row in
                strandLabel(row)
            }
        }
    }

    /// Columns too narrow for "Class 8" say "8", under a "Class" heading in the gutter.
    private var usesCompactTitles: Bool {
        layout.bands.contains { $0.width < KnowledgeMapMetrics.minimumBandWidth - 0.5 }
    }

    @ViewBuilder
    private func bandTitles(top: CGFloat) -> some View {
        if usesCompactTitles {
            Text("Class")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                .frame(width: layout.gutterWidth - KnowledgeMapMetrics.gutterTrailingGap, height: layout.headerHeight, alignment: .trailing)
                .offset(y: top)
                .accessibilityHidden(true)
        }
        ForEach(layout.bands, id: \.band.index) { band in
            Text(usesCompactTitles ? band.band.compactTitle : band.band.title)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(width: band.width - 4, height: layout.headerHeight)
                .offset(x: band.minX + 2, y: top)
                .accessibilityHidden(true)
        }
    }

    private func strandLabel(_ row: KnowledgeMapOverviewLayout.Row) -> some View {
        let strandName = map.strand(withID: row.strandID)?.name ?? row.strandID
        let skillIDs = (map.clusterIDsByStrandID[row.strandID] ?? []).flatMap { map.visibleSkillIDs(inCluster: $0) }
        return VStack(alignment: .leading, spacing: 2) {
            Text(strandName)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(KnowledgeMapMetrics.strandNameLineLimit)
                .fixedSize(horizontal: false, vertical: true)
            if let gapSummary = row.gapSummary {
                Text(gapSummary)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.spectrumAmber)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
        }
        .frame(width: row.labelFrame.width, height: row.labelFrame.height, alignment: .leading)
        .offset(x: row.labelFrame.minX, y: row.labelFrame.minY)
        .help(strandName)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(strandName): \(KnowledgeMapLegend.skillCount(skillIDs.count))")
        .accessibilityValue(map.hasLearnerData ? map.stateSummary(ofSkillIDs: skillIDs) : "Not placed yet")
    }
}

// MARK: - Still Layer

/// Everything that holds still: faint prerequisite lines, the cluster
/// tracks, the dots, the Mint glow (one blurred layer for all of it) and
/// the goal rings. Redrawn only when the map or the search changes.
private struct KnowledgeMapOverviewCanvas: View {
    let map: KnowledgeMapContent
    let layout: KnowledgeMapOverviewLayout
    let searchMatchIDs: Set<String>?

    var body: some View {
        Canvas { context, _ in
            let isSearching = searchMatchIDs != nil
            // Lines first, under everything, very faint: they're texture until
            // pointed at. A big graph's hundreds of lines get fainter still.
            let lineOpacity = isSearching ? 0.025 : min(max(8 / Double(max(map.visibleEdges.count, 1)), 0.03), 0.06)
            var lines = Path()
            for edge in map.visibleEdges {
                guard let prerequisite = layout.dot(forSkillID: edge.prerequisiteSkillId),
                      let skill = layout.dot(forSkillID: edge.skillId) else { continue }
                lines.addPath(KnowledgeMapEdgePath.curve(from: prerequisite.center, to: skill.center))
            }
            context.stroke(lines, with: .color(Color.white.opacity(lineOpacity)), lineWidth: 0.7)

            var tracks = Path()
            for track in layout.clusterTracks where track.dotCount > 1 {
                tracks.addRoundedRect(in: track.rect, cornerSize: CGSize(width: track.rect.height / 2, height: track.rect.height / 2))
            }
            context.fill(tracks, with: .color(Color.white.opacity(0.045)))

            let radius = KnowledgeMapMetrics.dotDiameter / 2
            // The Mint glow: every mastered dot's halo in one layer, blurred once.
            context.drawLayer { glowLayer in
                glowLayer.addFilter(.blur(radius: 3))
                for dot in layout.dots where map.state(ofSkillID: dot.skillID).glows {
                    guard searchMatchIDs?.contains(dot.skillID) ?? true else { continue }
                    glowLayer.fill(Circle().path(in: Self.square(around: dot.center, radius: radius + 2)), with: .color(CognifyDesign.Palette.spectrumMint.opacity(0.55)))
                }
            }

            for dot in layout.dots {
                let state = map.state(ofSkillID: dot.skillID)
                let isDimmed = isSearching && !(searchMatchIDs?.contains(dot.skillID) ?? false)
                var dotContext = context
                if isDimmed { dotContext.opacity = 0.22 }
                KnowledgeMapDotDrawing.draw(state: state, isGoal: map.isGoal(dot.skillID), at: dot.center, radius: radius, in: dotContext)
                if isSearching, !isDimmed {
                    context.stroke(Circle().path(in: Self.square(around: dot.center, radius: radius + 2.2)), with: .color(Color.white.opacity(0.85)), lineWidth: 1)
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    static func square(around center: CGPoint, radius: CGFloat) -> CGRect {
        CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)
    }
}

/// The curve from a prerequisite to the skill built on it: out sideways and
/// in sideways, so lines between rows read as flowing left to right.
enum KnowledgeMapEdgePath {
    static func curve(from start: CGPoint, to end: CGPoint) -> Path {
        var path = Path()
        path.move(to: start)
        let reach = max(abs(end.x - start.x) * 0.45, 14)
        let direction: CGFloat = end.x >= start.x ? 1 : -1
        path.addCurve(
            to: end,
            control1: CGPoint(x: start.x + reach * direction, y: start.y),
            control2: CGPoint(x: end.x - reach * direction, y: end.y)
        )
        return path
    }
}

// MARK: - Pulse Layer

/// The Violet pulse under ready-to-learn dots: the one thing on the map that
/// moves. A 1.6 s breath (the glow's own pulse curve) at 30 fps, paused while
/// the window isn't active; Reduce Motion holds it still and bright.
struct KnowledgeMapReadyPulseLayer: View {
    struct Dot {
        let center: CGPoint
        let isGoal: Bool
    }

    let dots: [Dot]
    let size: CGSize
    var fixedTime: TimeInterval?
    var reduceMotion: Bool?
    var radius: CGFloat = KnowledgeMapMetrics.dotDiameter / 2 + 3

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.appearsActive) private var appearsActive

    var body: some View {
        Group {
            if dots.isEmpty {
                Color.clear
            } else if let fixedTime {
                halo(pulse: GlowTiming.reducedMotionPulse(time: fixedTime))
            } else if reduceMotion ?? systemReduceMotion {
                halo(pulse: 0.85)
            } else {
                // Only opacity changes, so 30 fps is smooth.
                TimelineView(.animation(minimumInterval: 1.0 / 30.0, paused: !appearsActive)) { timelineContext in
                    halo(pulse: GlowTiming.reducedMotionPulse(time: timelineContext.date.timeIntervalSinceReferenceDate))
                }
            }
        }
        .frame(width: size.width, height: size.height)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func halo(pulse: Double) -> some View {
        Canvas { context, _ in
            context.drawLayer { haloLayer in
                haloLayer.addFilter(.blur(radius: 3.5))
                for dot in dots {
                    let rect = CGRect(x: dot.center.x - radius, y: dot.center.y - radius, width: radius * 2, height: radius * 2)
                    haloLayer.fill(Circle().path(in: rect), with: .color(CognifyDesign.Palette.spectrumViolet.opacity(0.9 * pulse)))
                }
            }
            // The dot itself on top of its halo, so the pulse never washes it out.
            for dot in dots {
                KnowledgeMapDotDrawing.draw(state: .readyToLearn, isGoal: dot.isGoal, at: dot.center, radius: KnowledgeMapMetrics.dotDiameter / 2, in: context)
            }
        }
    }
}

// MARK: - Interaction Layer

/// The pointer and the keyboard: which dot is pointed at (its lines lit, its
/// cluster ringed, its name in a tooltip), a click or Return to open it, and
/// the arrow keys to move between dots. Its own view, so a hover redraws
/// only this layer.
private struct KnowledgeMapOverviewInteractionLayer: View {
    let map: KnowledgeMapContent
    let layout: KnowledgeMapOverviewLayout
    var initialHighlightedSkillID: String?
    let onOpenSkill: (String) -> Void
    let onShowList: () -> Void

    @State private var hoveredSkillID: String?
    @State private var keyboardSkillID: String?
    @State private var hasPushedCursor = false
    @FocusState private var isFocused: Bool

    private var highlightedSkillID: String? {
        hoveredSkillID ?? (isFocused ? keyboardSkillID : nil) ?? initialHighlightedSkillID
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            if let highlightedSkillID, let dot = layout.dot(forSkillID: highlightedSkillID) {
                highlight(for: dot)
                KnowledgeMapSkillTooltip(map: map, skillID: highlightedSkillID)
                    .modifier(TooltipPlacement(anchor: dot.center, mapSize: layout.size))
                    .allowsHitTesting(false)
            }
        }
        .frame(width: layout.size.width, height: layout.size.height, alignment: .topLeading)
        .contentShape(Rectangle())
        .onContinuousHover { phase in
            switch phase {
            case .active(let location):
                setHovered(layout.dot(near: location)?.skillID)
            case .ended:
                setHovered(nil)
            }
        }
        .onTapGesture { location in
            guard let dot = layout.dot(near: location) else { return }
            keyboardSkillID = dot.skillID
            onOpenSkill(dot.skillID)
        }
        .onDisappear { setHovered(nil) }
        .focusable()
        .focused($isFocused)
        .focusEffectDisabled()
        .onMoveCommand { direction in
            let mapped: KnowledgeMapOverviewLayout.Direction
            switch direction {
            case .left: mapped = .left
            case .right: mapped = .right
            case .up: mapped = .up
            case .down: mapped = .down
            @unknown default: return
            }
            keyboardSkillID = layout.skillID(movingFrom: keyboardSkillID, mapped)
        }
        // No skill is picked on focus (a click focuses the map too): the first
        // arrow, or Return, picks the first dot; Return then opens the picked one.
        .onKeyPress(keys: [.return, .space]) { _ in
            guard let keyboardSkillID else {
                keyboardSkillID = layout.dots.first?.skillID
                return keyboardSkillID == nil ? .ignored : .handled
            }
            onOpenSkill(keyboardSkillID)
            return .handled
        }
        .overlay(alignment: .topLeading) {
            // The keyboard's place, ringed in Violet like a focus ring.
            if isFocused, let keyboardSkillID, let dot = layout.dot(forSkillID: keyboardSkillID) {
                Circle()
                    .strokeBorder(CognifyDesign.Palette.accent, lineWidth: 2)
                    .frame(width: 21, height: 21)
                    .offset(x: dot.center.x - 10.5, y: dot.center.y - 10.5)
                    .allowsHitTesting(false)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Map of \(KnowledgeMapLegend.skillCount(layout.dots.count))")
        .accessibilityValue(keyboardSkillID.map { map.accessibilityDescription(ofSkillID: $0) } ?? (map.hasLearnerData ? map.stateSummary(ofSkillIDs: layout.dots.map(\.skillID)) : "Not placed yet"))
        .accessibilityHint("Arrow keys move between skills; Return opens one. The list view reads every skill in turn.")
        .accessibilityAction(named: "Show as a list", onShowList)
    }

    /// The pointed-at skill's own lines (prerequisites Amber when they're
    /// gaps, white otherwise; what it unlocks Violet), rings on what they
    /// join, and its cluster's tracks outlined.
    private func highlight(for dot: KnowledgeMapOverviewLayout.Dot) -> some View {
        Canvas { context, _ in
            let radius = KnowledgeMapMetrics.dotDiameter / 2
            for track in layout.clusterTracks where track.clusterID == dot.clusterID {
                let outline = track.rect.insetBy(dx: -0.5, dy: -0.5)
                context.stroke(Path(roundedRect: outline, cornerRadius: outline.height / 2), with: .color(Color.white.opacity(0.38)), lineWidth: 1)
            }
            for prerequisiteID in map.prerequisiteIDs(of: dot.skillID) {
                guard let prerequisite = layout.dot(forSkillID: prerequisiteID) else { continue }
                let color = map.state(ofSkillID: prerequisiteID) == .gap
                    ? CognifyDesign.Palette.spectrumAmber.opacity(0.85)
                    : Color.white.opacity(0.55)
                context.stroke(KnowledgeMapEdgePath.curve(from: prerequisite.center, to: dot.center), with: .color(color), lineWidth: 1.3)
                context.stroke(Circle().path(in: square(around: prerequisite.center, radius: radius + 2)), with: .color(color), lineWidth: 1.2)
            }
            for dependentID in map.dependentIDs(of: dot.skillID) {
                guard let dependent = layout.dot(forSkillID: dependentID) else { continue }
                let color = CognifyDesign.Palette.spectrumViolet.opacity(0.75)
                context.stroke(KnowledgeMapEdgePath.curve(from: dot.center, to: dependent.center), with: .color(color), lineWidth: 1.3)
                context.stroke(Circle().path(in: square(around: dependent.center, radius: radius + 2)), with: .color(color), lineWidth: 1.2)
            }
            context.stroke(Circle().path(in: square(around: dot.center, radius: radius + 3.5)), with: .color(Color.white.opacity(0.95)), lineWidth: 1.5)
        }
        .allowsHitTesting(false)
    }

    private func square(around center: CGPoint, radius: CGFloat) -> CGRect {
        CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)
    }

    /// The pointing hand only over a dot (the map between dots isn't a control).
    private func setHovered(_ skillID: String?) {
        guard skillID != hoveredSkillID else { return }
        hoveredSkillID = skillID
        if skillID != nil, !hasPushedCursor {
            NSCursor.pointingHand.push()
            hasPushedCursor = true
        } else if skillID == nil, hasPushedCursor {
            NSCursor.pop()
            hasPushedCursor = false
        }
    }
}

/// Puts the tooltip above its dot when there's room (below otherwise),
/// centred on it but kept inside the map.
private struct TooltipPlacement: ViewModifier {
    let anchor: CGPoint
    let mapSize: CGSize

    static let width: CGFloat = 250
    static let roomNeededAbove: CGFloat = 86

    func body(content: Content) -> some View {
        let x = min(max(anchor.x - Self.width / 2, 0), max(mapSize.width - Self.width, 0))
        if anchor.y > Self.roomNeededAbove {
            content
                .frame(width: Self.width)
                .frame(width: Self.width, height: anchor.y - 12, alignment: .bottom)
                .offset(x: x)
        } else {
            content
                .frame(width: Self.width)
                .offset(x: x, y: anchor.y + 12)
        }
    }
}

/// The pointed-at skill's name, state and cluster.
struct KnowledgeMapSkillTooltip: View {
    let map: KnowledgeMapContent
    let skillID: String

    var body: some View {
        let state = map.state(ofSkillID: skillID)
        let skill = map.skill(withID: skillID)
        VStack(alignment: .leading, spacing: 4) {
            Text(skill?.name ?? skillID)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .lineLimit(3)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 5) {
                KnowledgeMapStateGlyph(state: state, isGoal: map.isGoal(skillID), diameter: 7)
                Text(map.stateDescription(ofSkillID: skillID))
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(state.textColor)
                if state != .gap, let gradeLabel = skill?.gradeLabel {
                    Text("· \(gradeLabel)")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                }
            }
            if let clusterName = skill.flatMap({ map.cluster(withID: $0.clusterId)?.name }) {
                Text(clusterName)
                    .font(.system(size: 11))
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(CognifyDesign.Palette.surface1))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(CognifyDesign.Palette.strongHairline, lineWidth: 1))
        .shadow(color: .black.opacity(0.45), radius: 10, y: 4)
        .accessibilityHidden(true)
    }
}
