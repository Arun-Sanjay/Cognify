//
//  KnowledgeMapLayout.swift
//  Cognify
//
//  Where everything on the Map goes, as pure functions of the map's content
//  and a width: the same graph and learner state always give the same
//  picture, and nothing here depends on what was on screen before.
//
//  The overview is a grid: one row per strand (foundations at the top),
//  one column per class band (KnowledgeMapGradeBand), and each skill a dot
//  in its strand's row and its class's column, grouped by cluster. Columns
//  that hold more skills are drawn wider, so the busiest rows (a BE
//  semester's linear algebra) don't stack up tall. About 400 skills and 800
//  edges fit in roughly 1,200 pt of a 680 pt wide window.
//
//  A cluster, zoomed in, is a small left-to-right diagram: its skills in
//  columns by how deep they sit inside the cluster (a skill one column right
//  of everything it builds on there), each column ordered to keep lines
//  from crossing.
//

import AppKit
import SwiftUI

// MARK: - Metrics

enum KnowledgeMapMetrics {
    static let dotDiameter: CGFloat = 9
    /// Centre to centre, across and down.
    static let dotPitch: CGFloat = 13
    static let cellHorizontalPadding: CGFloat = 7
    static let rowVerticalPadding: CGFloat = 9
    static let rowLabelVerticalPadding: CGFloat = 8
    static let headerHeight: CGFloat = 26
    /// Room for a band's title ("Class 5–7", "BE sem 1"). Narrower bands show the compact title.
    static let minimumBandWidth: CGFloat = 56
    static let minimumGutterWidth: CGFloat = 118
    static let maximumGutterWidth: CGFloat = 178
    /// The gutter's label sits this far from the first band.
    static let gutterTrailingGap: CGFloat = 12
    static let strandNameFont = NSFont.systemFont(ofSize: 12, weight: .medium)
    static let strandNameLineLimit = 3
    static let gapLineHeight: CGFloat = 14
    /// Band titles repeat under a map taller than this many rows.
    static let footerRowThreshold = 10

    static let clusterNodeHeight: CGFloat = 90
    static let clusterNodeRowGap: CGFloat = 12
    static let clusterColumnGap: CGFloat = 32
    static let clusterMinimumColumnGap: CGFloat = 16
    static let clusterMaximumNodeWidth: CGFloat = 236
}

// MARK: - Overview

struct KnowledgeMapOverviewLayout {
    struct Band {
        let band: KnowledgeMapGradeBand
        let minX: CGFloat
        let width: CGFloat
        let dotsPerLine: Int
        var midX: CGFloat { minX + width / 2 }
    }

    struct Row {
        let strandID: String
        let index: Int
        let frame: CGRect
        /// The strand's name (and its gap line) in the gutter.
        let labelFrame: CGRect
        let gapSummary: String?
    }

    struct Dot {
        let skillID: String
        let clusterID: String
        let center: CGPoint
        let rowIndex: Int
        let bandIndex: Int
    }

    let size: CGSize
    let gutterWidth: CGFloat
    let headerHeight: CGFloat
    let bands: [Band]
    let rows: [Row]
    /// In reading order: row by row, band by band, line by line.
    let dots: [Dot]
    /// A rounded bar behind each run of one cluster's dots on one line, so clusters read as groups.
    struct ClusterTrack {
        let clusterID: String
        let rect: CGRect
        let dotCount: Int
    }

    let clusterTracks: [ClusterTrack]
    /// Where the band titles repeat at the bottom (nil when the map is short).
    let footerTop: CGFloat?

    private let dotIndexBySkillID: [String: Int]

    init(map: KnowledgeMapContent, width: CGFloat) {
        typealias Metrics = KnowledgeMapMetrics
        let width = max(width, 320)
        let gutterWidth = min(max(width * 0.2, Metrics.minimumGutterWidth), Metrics.maximumGutterWidth)
        self.gutterWidth = gutterWidth
        headerHeight = Metrics.headerHeight

        // Skills by strand and band, each cell in cluster order.
        let bandsInOrder = map.gradeBands
        var cellSkillIDs: [String: [Int: [(skillID: String, clusterID: String)]]] = [:]
        for strand in map.strands {
            for clusterID in map.clusterIDsByStrandID[strand.strandId] ?? [] {
                for skillID in map.visibleSkillIDs(inCluster: clusterID) {
                    guard let grade = map.skill(withID: skillID)?.grade,
                          let bandIndex = bandsInOrder.firstIndex(where: { $0.contains(grade: grade) }) else { continue }
                    cellSkillIDs[strand.strandId, default: [:]][bandIndex, default: []].append((skillID, clusterID))
                }
            }
        }

        // Band widths: every band fits its title, and the spare width goes
        // where it shortens the map most (the busiest columns).
        let available = max(width - gutterWidth, CGFloat(bandsInOrder.count) * 24)
        let cellCounts = map.strands.map { strand in
            bandsInOrder.indices.map { cellSkillIDs[strand.strandId]?[$0]?.count ?? 0 }
        }
        let bandWidths = Self.bandWidths(cellCounts: cellCounts, bandCount: bandsInOrder.count, available: available)
        var bands: [Band] = []
        var bandX = gutterWidth
        for (bandIndex, band) in bandsInOrder.enumerated() {
            let bandWidth = bandWidths[bandIndex]
            bands.append(Band(band: band, minX: bandX, width: bandWidth, dotsPerLine: Self.dotsPerLine(inBandWidth: bandWidth)))
            bandX += bandWidth
        }
        self.bands = bands

        // Rows, then the dots in them.
        var rows: [Row] = []
        var dots: [Dot] = []
        var clusterTracks: [ClusterTrack] = []
        var rowTop = Metrics.headerHeight
        let labelWidth = gutterWidth - Metrics.gutterTrailingGap
        for (rowIndex, strand) in map.strands.enumerated() {
            let cells = cellSkillIDs[strand.strandId] ?? [:]
            let lineCounts = bands.indices.map { bandIndex -> Int in
                let count = cells[bandIndex]?.count ?? 0
                return count == 0 ? 0 : Int((Double(count) / Double(bands[bandIndex].dotsPerLine)).rounded(.up))
            }
            let mostLines = lineCounts.max() ?? 0
            let dotsHeight = CGFloat(mostLines) * Metrics.dotPitch - (Metrics.dotPitch - Metrics.dotDiameter)
            let gapSummary = map.hasLearnerData ? map.gapSummary(forStrand: strand.strandId) : nil
            let labelHeight = Self.strandNameHeight(strand.name, width: labelWidth) + (gapSummary == nil ? 0 : Metrics.gapLineHeight + 2)
            let rowHeight = ceil(max(dotsHeight + 2 * Metrics.rowVerticalPadding, labelHeight + 2 * Metrics.rowLabelVerticalPadding))
            let rowFrame = CGRect(x: 0, y: rowTop, width: width, height: rowHeight)
            rows.append(Row(
                strandID: strand.strandId,
                index: rowIndex,
                frame: rowFrame,
                labelFrame: CGRect(x: 0, y: rowTop, width: labelWidth, height: rowHeight),
                gapSummary: gapSummary
            ))

            for (bandIndex, band) in bands.enumerated() {
                guard let cell = cells[bandIndex], !cell.isEmpty else { continue }
                let blockHeight = CGFloat(lineCounts[bandIndex]) * Metrics.dotPitch - (Metrics.dotPitch - Metrics.dotDiameter)
                let blockTop = rowTop + (rowHeight - blockHeight) / 2
                let radius = Metrics.dotDiameter / 2
                var run: (clusterID: String, line: Int, first: CGPoint, last: CGPoint, count: Int)?
                for (position, entry) in cell.enumerated() {
                    let line = position / band.dotsPerLine
                    let column = position % band.dotsPerLine
                    let center = CGPoint(
                        x: band.minX + Metrics.cellHorizontalPadding + radius + CGFloat(column) * Metrics.dotPitch,
                        y: blockTop + radius + CGFloat(line) * Metrics.dotPitch
                    )
                    dots.append(Dot(skillID: entry.skillID, clusterID: entry.clusterID, center: center, rowIndex: rowIndex, bandIndex: bandIndex))
                    if let current = run, current.clusterID == entry.clusterID, current.line == line {
                        run = (current.clusterID, line, current.first, center, current.count + 1)
                    } else {
                        if let finished = run { clusterTracks.append(Self.track(finished.clusterID, from: finished.first, to: finished.last, count: finished.count)) }
                        run = (entry.clusterID, line, center, center, 1)
                    }
                }
                if let finished = run { clusterTracks.append(Self.track(finished.clusterID, from: finished.first, to: finished.last, count: finished.count)) }
            }
            rowTop += rowHeight
        }
        self.rows = rows
        self.dots = dots
        self.clusterTracks = clusterTracks
        dotIndexBySkillID = Dictionary(dots.enumerated().map { ($0.element.skillID, $0.offset) }, uniquingKeysWith: { first, _ in first })

        if rows.count > Metrics.footerRowThreshold {
            footerTop = rowTop
            rowTop += Metrics.headerHeight
        } else {
            footerTop = nil
        }
        size = CGSize(width: width, height: rowTop)
    }

    // MARK: Finding Dots

    func dot(forSkillID skillID: String) -> Dot? {
        dotIndexBySkillID[skillID].map { dots[$0] }
    }

    /// The dot under the pointer (within half a pitch and a bit), nearest first.
    func dot(near point: CGPoint) -> Dot? {
        let reach = KnowledgeMapMetrics.dotPitch * 0.75
        var nearest: (dot: Dot, distance: CGFloat)?
        for dot in dots {
            let distance = hypot(dot.center.x - point.x, dot.center.y - point.y)
            if distance <= reach, distance < (nearest?.distance ?? .greatestFiniteMagnitude) {
                nearest = (dot, distance)
            }
        }
        return nearest?.dot
    }

    enum Direction {
        case left, right, up, down
    }

    /// The skill the arrow keys move to: along the strand's row for left and
    /// right (in reading order), to the nearest dot in the row above or below.
    func skillID(movingFrom skillID: String?, _ direction: Direction) -> String? {
        guard let skillID, let index = dotIndexBySkillID[skillID] else { return dots.first?.skillID }
        let current = dots[index]
        switch direction {
        case .left:
            guard index > 0, dots[index - 1].rowIndex == current.rowIndex else { return skillID }
            return dots[index - 1].skillID
        case .right:
            guard index + 1 < dots.count, dots[index + 1].rowIndex == current.rowIndex else { return skillID }
            return dots[index + 1].skillID
        case .up, .down:
            let targetRow = current.rowIndex + (direction == .up ? -1 : 1)
            let candidates = dots.filter { $0.rowIndex == targetRow }
            let nearest = candidates.min { first, second in
                let firstScore = abs(first.center.x - current.center.x) + 0.25 * abs(first.center.y - current.center.y)
                let secondScore = abs(second.center.x - current.center.x) + 0.25 * abs(second.center.y - current.center.y)
                return firstScore < secondScore
            }
            return nearest?.skillID ?? skillID
        }
    }

    // MARK: Helpers

    private static func track(_ clusterID: String, from first: CGPoint, to last: CGPoint, count: Int) -> ClusterTrack {
        let halfPitch = KnowledgeMapMetrics.dotPitch / 2
        let rect = CGRect(x: first.x - halfPitch, y: first.y - halfPitch, width: last.x - first.x + 2 * halfPitch, height: 2 * halfPitch)
        return ClusterTrack(clusterID: clusterID, rect: rect, dotCount: count)
    }

    /// The width a band needs for `dotsPerLine` dots side by side.
    private static func bandWidth(forDotsPerLine dotsPerLine: Int) -> CGFloat {
        typealias Metrics = KnowledgeMapMetrics
        return 2 * Metrics.cellHorizontalPadding + CGFloat(dotsPerLine) * Metrics.dotPitch - (Metrics.dotPitch - Metrics.dotDiameter)
    }

    private static func dotsPerLine(inBandWidth width: CGFloat) -> Int {
        typealias Metrics = KnowledgeMapMetrics
        let usable = width - 2 * Metrics.cellHorizontalPadding + (Metrics.dotPitch - Metrics.dotDiameter)
        return max(1, Int(usable / Metrics.dotPitch))
    }

    /// Band widths for `available` points: every band starts at its title's
    /// width (or, in a narrow window, one dot's), then each spare dot column
    /// goes to the band where it saves the most lines over the whole map (a
    /// row is as tall as its tallest cell), and what's left over is shared
    /// evenly. Same counts, same widths.
    private static func bandWidths(cellCounts: [[Int]], bandCount: Int, available: CGFloat) -> [CGFloat] {
        guard bandCount > 0 else { return [] }
        let startingWidth = available >= KnowledgeMapMetrics.minimumBandWidth * CGFloat(bandCount)
            ? KnowledgeMapMetrics.minimumBandWidth
            : Self.bandWidth(forDotsPerLine: 1)
        let minimumTotal = startingWidth * CGFloat(bandCount)
        guard available > minimumTotal else {
            return Array(repeating: available / CGFloat(bandCount), count: bandCount)
        }
        var widths = Array(repeating: startingWidth, count: bandCount)
        var dotsPerLine = widths.map { Self.dotsPerLine(inBandWidth: $0) }
        var remaining = available - minimumTotal

        func totalLines(_ perLine: [Int]) -> Int {
            cellCounts.reduce(0) { total, rowCounts in
                total + (rowCounts.indices.map { bandIndex in
                    let count = rowCounts[bandIndex]
                    return count == 0 ? 0 : (count + perLine[bandIndex] - 1) / perLine[bandIndex]
                }.max() ?? 0)
            }
        }
        /// Lines a band holds, summed over rows: where to widen when no single step shortens a row.
        func linesHeld(_ bandIndex: Int, _ perLine: [Int]) -> Int {
            cellCounts.reduce(0) { total, rowCounts in
                let count = rowCounts[bandIndex]
                return total + (count == 0 ? 0 : (count + perLine[bandIndex] - 1) / perLine[bandIndex])
            }
        }

        while true {
            var best: (bandIndex: Int, saving: Int, held: Int, cost: CGFloat)?
            let currentLines = totalLines(dotsPerLine)
            for bandIndex in 0..<bandCount {
                let cost = Self.bandWidth(forDotsPerLine: dotsPerLine[bandIndex] + 1) - widths[bandIndex]
                guard cost <= remaining else { continue }
                var widened = dotsPerLine
                widened[bandIndex] += 1
                let saving = currentLines - totalLines(widened)
                let held = linesHeld(bandIndex, dotsPerLine)
                guard held > cellCounts.count(where: { $0[bandIndex] > 0 }) else { continue }
                if let current = best, (saving, held) <= (current.saving, current.held) { continue }
                best = (bandIndex, saving, held, cost)
            }
            guard let best else { break }
            widths[best.bandIndex] += best.cost
            dotsPerLine[best.bandIndex] += 1
            remaining -= best.cost
        }
        return widths.map { $0 + remaining / CGFloat(bandCount) }
    }

    /// The strand name's height in the gutter, at most two lines (the label truncates past that).
    private static func strandNameHeight(_ name: String, width: CGFloat) -> CGFloat {
        let font = KnowledgeMapMetrics.strandNameFont
        let lineHeight = ceil(font.ascender - font.descender + font.leading)
        let measured = NSAttributedString(string: name, attributes: [.font: font])
            .boundingRect(with: CGSize(width: max(width, 40), height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading])
            .height
        let lines = min(max(Int((measured / lineHeight).rounded()), 1), KnowledgeMapMetrics.strandNameLineLimit)
        return CGFloat(lines) * lineHeight
    }
}

// MARK: - A Cluster, Zoomed In

struct KnowledgeMapClusterLayout {
    struct Node {
        let skillID: String
        let frame: CGRect
        let column: Int
    }

    struct Edge: Hashable {
        let prerequisiteSkillID: String
        let skillID: String
    }

    let size: CGSize
    let nodes: [Node]
    /// Prerequisite edges inside the cluster.
    let edges: [Edge]
    private let nodeIndexBySkillID: [String: Int]

    init(map: KnowledgeMapContent, clusterID: String, width: CGFloat) {
        typealias Metrics = KnowledgeMapMetrics
        let skillIDs = map.visibleSkillIDs(inCluster: clusterID)
        let members = Set(skillIDs)
        var edges: [Edge] = []
        for skillID in skillIDs {
            for prerequisiteID in map.prerequisiteIDs(of: skillID) where members.contains(prerequisiteID) {
                edges.append(Edge(prerequisiteSkillID: prerequisiteID, skillID: skillID))
            }
        }
        self.edges = edges

        // Depth inside the cluster: one more than the deepest prerequisite there.
        var depthBySkillID: [String: Int] = [:]
        func depth(of skillID: String, visiting: Set<String>) -> Int {
            if let known = depthBySkillID[skillID] { return known }
            let prerequisites = map.prerequisiteIDs(of: skillID).filter { members.contains($0) && !visiting.contains($0) }
            let value = (prerequisites.map { depth(of: $0, visiting: visiting.union([skillID])) }.max() ?? -1) + 1
            depthBySkillID[skillID] = value
            return value
        }
        for skillID in skillIDs { _ = depth(of: skillID, visiting: []) }

        // Columns, each ordered by where its prerequisites sit (barycentre), then class, then graph order.
        let columnCount = (depthBySkillID.values.max() ?? 0) + 1
        var columns: [[String]] = Array(repeating: [], count: skillIDs.isEmpty ? 0 : columnCount)
        for skillID in skillIDs { columns[depthBySkillID[skillID] ?? 0].append(skillID) }
        var positionBySkillID: [String: Double] = [:]
        for columnIndex in columns.indices {
            let ordered = columns[columnIndex].sorted { first, second in
                let firstCentre = Self.barycentre(of: first, positions: positionBySkillID, map: map, members: members)
                let secondCentre = Self.barycentre(of: second, positions: positionBySkillID, map: map, members: members)
                if let firstCentre, let secondCentre, abs(firstCentre - secondCentre) > 0.001 { return firstCentre < secondCentre }
                let firstGrade = map.skill(withID: first)?.grade ?? 0
                let secondGrade = map.skill(withID: second)?.grade ?? 0
                if firstGrade != secondGrade { return firstGrade < secondGrade }
                return map.graphOrder(ofSkillID: first) < map.graphOrder(ofSkillID: second)
            }
            columns[columnIndex] = ordered
            for (position, skillID) in ordered.enumerated() {
                // Centred positions, so a short column lines up with the middle of a tall one.
                positionBySkillID[skillID] = Double(position) - Double(ordered.count - 1) / 2
            }
        }

        // Sizes: columns share the width, nodes no wider than reads well; the diagram is centred.
        let count = CGFloat(max(columns.count, 1))
        var columnGap = Metrics.clusterColumnGap
        var nodeWidth = (width - columnGap * (count - 1)) / count
        if nodeWidth < 140 {
            columnGap = Metrics.clusterMinimumColumnGap
            nodeWidth = (width - columnGap * (count - 1)) / count
        }
        // Never wider than fits: a deep cluster in a narrow window gets narrow nodes (their names truncate).
        nodeWidth = min(max(nodeWidth, 1), Metrics.clusterMaximumNodeWidth)
        let diagramWidth = nodeWidth * count + columnGap * (count - 1)
        let leadingInset = max((width - diagramWidth) / 2, 0)
        let tallestColumn = columns.map(\.count).max() ?? 0
        let diagramHeight = CGFloat(tallestColumn) * Metrics.clusterNodeHeight + CGFloat(max(tallestColumn - 1, 0)) * Metrics.clusterNodeRowGap

        var nodes: [Node] = []
        for (columnIndex, column) in columns.enumerated() {
            let columnHeight = CGFloat(column.count) * Metrics.clusterNodeHeight + CGFloat(max(column.count - 1, 0)) * Metrics.clusterNodeRowGap
            var nodeTop = (diagramHeight - columnHeight) / 2
            let nodeX = leadingInset + CGFloat(columnIndex) * (nodeWidth + columnGap)
            for skillID in column {
                nodes.append(Node(skillID: skillID, frame: CGRect(x: nodeX, y: nodeTop, width: nodeWidth, height: Metrics.clusterNodeHeight), column: columnIndex))
                nodeTop += Metrics.clusterNodeHeight + Metrics.clusterNodeRowGap
            }
        }
        self.nodes = nodes
        nodeIndexBySkillID = Dictionary(nodes.enumerated().map { ($0.element.skillID, $0.offset) }, uniquingKeysWith: { first, _ in first })
        size = CGSize(width: width, height: diagramHeight)
    }

    func node(forSkillID skillID: String) -> Node? {
        nodeIndexBySkillID[skillID].map { nodes[$0] }
    }

    private static func barycentre(of skillID: String, positions: [String: Double], map: KnowledgeMapContent, members: Set<String>) -> Double? {
        let placed = map.prerequisiteIDs(of: skillID).filter { members.contains($0) }.compactMap { positions[$0] }
        guard !placed.isEmpty else { return nil }
        return placed.reduce(0, +) / Double(placed.count)
    }
}

// MARK: - Layout Containers

/// Takes the width it's offered and the height `heightForWidth` gives for
/// it, so a drawing whose height depends on its width (the overview, a
/// cluster's diagram) can sit in a scrolling page.
struct KnowledgeMapHeightForWidthLayout: Layout {
    let heightForWidth: (CGFloat) -> CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let proposedWidth = proposal.width ?? 640
        let width = proposedWidth.isFinite ? proposedWidth : 640
        return CGSize(width: width, height: heightForWidth(width))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for subview in subviews {
            subview.place(at: bounds.origin, anchor: .topLeading, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
        }
    }
}

/// Chips in lines that wrap, each at its own width (capped to the line).
struct KnowledgeMapFlowLayout: Layout {
    var horizontalSpacing: CGFloat = 8
    var verticalSpacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? .greatestFiniteMagnitude
        let placements = arrange(width: width, subviews: subviews)
        let usedWidth = placements.map(\.frame.maxX).max() ?? 0
        let height = placements.map(\.frame.maxY).max() ?? 0
        return CGSize(width: width == .greatestFiniteMagnitude ? usedWidth : width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for placement in arrange(width: bounds.width, subviews: subviews) {
            subviews[placement.index].place(
                at: CGPoint(x: bounds.minX + placement.frame.minX, y: bounds.minY + placement.frame.minY),
                anchor: .topLeading,
                proposal: ProposedViewSize(width: placement.frame.width, height: placement.frame.height)
            )
        }
    }

    private struct Placement {
        let index: Int
        let frame: CGRect
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Placement] {
        var placements: [Placement] = []
        var lineX: CGFloat = 0
        var lineY: CGFloat = 0
        var lineHeight: CGFloat = 0
        for index in subviews.indices {
            let idealSize = subviews[index].sizeThatFits(.unspecified)
            let itemWidth = min(idealSize.width, width)
            let itemSize = itemWidth < idealSize.width
                ? subviews[index].sizeThatFits(ProposedViewSize(width: itemWidth, height: nil))
                : idealSize
            if lineX > 0, lineX + itemWidth > width {
                lineX = 0
                lineY += lineHeight + verticalSpacing
                lineHeight = 0
            }
            placements.append(Placement(index: index, frame: CGRect(x: lineX, y: lineY, width: itemWidth, height: itemSize.height)))
            lineX += itemWidth + horizontalSpacing
            lineHeight = max(lineHeight, itemSize.height)
        }
        return placements
    }
}
