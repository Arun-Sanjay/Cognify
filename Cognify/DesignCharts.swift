//
//  DesignCharts.swift
//  Cognify
//
//  Small charts for cards: a sparkline (a trend at a glance) and the streak
//  heat map (12 weeks of practice). No gridlines, no axes: they sit beside a
//  hero number that carries the exact value, and VoiceOver gets a summary.
//

import SwiftUI

// MARK: - Sparkline

/// A trend line: a Catmull-Rom curve through the values (smooth, and it
/// passes through every point), with an area under it fading from 24% of
/// the colour to nothing, and a dot on the latest value.
struct Sparkline: View {
    let values: [Double]
    var color: Color = CognifyDesign.Palette.accent
    var lineWidth: CGFloat = 1.5
    var showsLatestValueDot = true
    /// What VoiceOver says the line shows, such as "Minutes practised, last 14 days".
    var accessibilityTitle = "Trend"

    var body: some View {
        GeometryReader { geometry in
            let points = SparklineGeometry.points(values: values, in: CGRect(origin: .zero, size: geometry.size), inset: lineWidth + 2)
            ZStack {
                SparklineShape(points: points, closesArea: true)
                    .fill(LinearGradient(colors: [color.opacity(0.24), color.opacity(0)], startPoint: .top, endPoint: .bottom))
                SparklineShape(points: points, closesArea: false)
                    .stroke(color, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round))
                if showsLatestValueDot, let latestPoint = points.last {
                    Circle()
                        .fill(color)
                        .frame(width: lineWidth * 3, height: lineWidth * 3)
                        .background(Circle().fill(color.opacity(0.25)).frame(width: lineWidth * 6, height: lineWidth * 6))
                        .position(latestPoint)
                }
            }
        }
        .accessibilityElement()
        .accessibilityLabel(accessibilityTitle)
        .accessibilityValue(accessibilitySummary)
    }

    private var accessibilitySummary: String {
        guard let first = values.first, let last = values.last, let lowest = values.min(), let highest = values.max() else {
            return "No data"
        }
        let direction = last > first ? "up" : (last < first ? "down" : "flat")
        return "\(direction), from \(first.formatted()) to \(last.formatted()); lowest \(lowest.formatted()), highest \(highest.formatted())"
    }
}

/// Where the sparkline's points go in a rectangle.
enum SparklineGeometry {
    /// Evenly spaced left to right, lowest value at the bottom; `inset`
    /// keeps the stroke and the dot inside. Equal values make a flat line
    /// through the middle; one value, a flat line across.
    static func points(values: [Double], in rect: CGRect, inset: CGFloat) -> [CGPoint] {
        guard !values.isEmpty else { return [] }
        let drawingRect = rect.insetBy(dx: inset, dy: inset)
        let lowest = values.min() ?? 0
        let highest = values.max() ?? 0
        let range = highest - lowest
        let normalizedValues = values.map { range > 0 ? ($0 - lowest) / range : 0.5 }
        if normalizedValues.count == 1 {
            let y = drawingRect.maxY - CGFloat(normalizedValues[0]) * drawingRect.height
            return [CGPoint(x: drawingRect.minX, y: y), CGPoint(x: drawingRect.maxX, y: y)]
        }
        return normalizedValues.enumerated().map { index, normalizedValue in
            CGPoint(
                x: drawingRect.minX + drawingRect.width * CGFloat(index) / CGFloat(normalizedValues.count - 1),
                y: drawingRect.maxY - CGFloat(normalizedValue) * drawingRect.height
            )
        }
    }
}

/// The Catmull-Rom curve through the points (as cubic Béziers), optionally
/// closed down to the bottom edge for the area fill.
struct SparklineShape: Shape {
    let points: [CGPoint]
    let closesArea: Bool

    func path(in rect: CGRect) -> Path {
        var path = Path()
        guard let firstPoint = points.first, let lastPoint = points.last else { return path }
        // Control points are kept inside the points' own vertical range, so the
        // curve never bulges past the highest or lowest value (or the frame).
        let lowestY = points.map(\.y).min() ?? rect.minY
        let highestY = points.map(\.y).max() ?? rect.maxY
        func clampedVertically(_ point: CGPoint) -> CGPoint {
            CGPoint(x: point.x, y: min(max(point.y, lowestY), highestY))
        }

        path.move(to: firstPoint)
        for segmentIndex in 0..<(points.count - 1) {
            let previousPoint = points[max(segmentIndex - 1, 0)]
            let startPoint = points[segmentIndex]
            let endPoint = points[segmentIndex + 1]
            let nextPoint = points[min(segmentIndex + 2, points.count - 1)]
            // Uniform Catmull-Rom → Bézier: each control point is a sixth of
            // the way along the neighbours' chord.
            let firstControlPoint = CGPoint(
                x: startPoint.x + (endPoint.x - previousPoint.x) / 6,
                y: startPoint.y + (endPoint.y - previousPoint.y) / 6
            )
            let secondControlPoint = CGPoint(
                x: endPoint.x - (nextPoint.x - startPoint.x) / 6,
                y: endPoint.y - (nextPoint.y - startPoint.y) / 6
            )
            path.addCurve(to: endPoint, control1: clampedVertically(firstControlPoint), control2: clampedVertically(secondControlPoint))
        }
        if closesArea {
            path.addLine(to: CGPoint(x: lastPoint.x, y: rect.maxY))
            path.addLine(to: CGPoint(x: firstPoint.x, y: rect.maxY))
            path.closeSubpath()
        }
        return path
    }
}

// MARK: - Streak Heat Map

/// Twelve weeks of practice: 12 columns of 7 days (Monday at the top, the
/// newest week on the right), each day one of five Mint steps.
struct StreakHeatMap: View {
    static let weekCount = 12
    static let dayCount = 7

    /// 84 days, oldest first, each 0 (nothing) ... 4 (a lot). Missing days
    /// at the end count as nothing; extra values are ignored.
    let dailyLevels: [Int]
    var cellSize: CGFloat = 10
    var cellSpacing: CGFloat = 3

    /// The five-step Mint ramp: an empty cell, then four strengths.
    static func cellColor(level: Int) -> Color {
        switch min(max(level, 0), 4) {
        case 0: Color.white.opacity(0.06)
        case 1: CognifyDesign.Palette.spectrumMint.opacity(0.28)
        case 2: CognifyDesign.Palette.spectrumMint.opacity(0.48)
        case 3: CognifyDesign.Palette.spectrumMint.opacity(0.72)
        default: CognifyDesign.Palette.spectrumMint
        }
    }

    var body: some View {
        HStack(spacing: cellSpacing) {
            ForEach(0..<Self.weekCount, id: \.self) { weekIndex in
                VStack(spacing: cellSpacing) {
                    ForEach(0..<Self.dayCount, id: \.self) { dayIndex in
                        RoundedRectangle(cornerRadius: cellSize / 4, style: .continuous)
                            .fill(Self.cellColor(level: level(weekIndex: weekIndex, dayIndex: dayIndex)))
                            .frame(width: cellSize, height: cellSize)
                    }
                }
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Practice, last 12 weeks")
        .accessibilityValue("\(activeDayCount) of \(Self.weekCount * Self.dayCount) days practised")
    }

    private func level(weekIndex: Int, dayIndex: Int) -> Int {
        let dayNumber = weekIndex * Self.dayCount + dayIndex
        return dayNumber < dailyLevels.count ? dailyLevels[dayNumber] : 0
    }

    private var activeDayCount: Int {
        dailyLevels.prefix(Self.weekCount * Self.dayCount).filter { $0 > 0 }.count
    }
}

/// "Less ▢▢▢▢▢ More" under the heat map.
struct StreakHeatMapLegend: View {
    var cellSize: CGFloat = 10

    var body: some View {
        HStack(spacing: 4) {
            Text("Less")
            ForEach(0..<5, id: \.self) { level in
                RoundedRectangle(cornerRadius: cellSize / 4, style: .continuous)
                    .fill(StreakHeatMap.cellColor(level: level))
                    .frame(width: cellSize, height: cellSize)
            }
            Text("More")
        }
        .font(CognifyDesign.Typography.meta)
        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
        .accessibilityHidden(true)
    }
}
