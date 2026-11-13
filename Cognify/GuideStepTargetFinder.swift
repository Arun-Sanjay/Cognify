//
//  GuideStepTargetFinder.swift
//  Cognify
//
//  Finds a Quick Step Guide step's target (the button, tab or field its
//  `target` names, like "Sync") on screen, so the pointer can fly to it.
//  Three ways, fastest first:
//
//    1. Accessibility: the app the user is working in, read through its
//       accessibility tree (titles, descriptions, values of on-screen
//       elements, its menu bar's top items). Tens of milliseconds, exact.
//    2. On-device text recognition (Vision) on a fresh capture of every
//       display, Cognify's own windows left out (so the guide never finds
//       itself). For apps with a thin accessibility tree (web views, games,
//       Electron). A few hundred milliseconds.
//    3. Haiku looks at the same capture (the bridge's locate_on_screen).
//       Seconds; only when the user asked (a click or a tick), never on hover.
//
//  Matching ignores case, accents, a trailing "…" or ":", and wants whole
//  words: "Sync" matches "Sync" and "Sync Settings", not "Synchronize".
//

import AppKit
import ApplicationServices
import Vision

nonisolated struct FoundGuideTarget: Sendable {
    /// AppKit global coordinates (bottom-left origin).
    let globalPoint: CGPoint
    let displayFrame: CGRect
    /// For the debug log: "accessibility", "text recognition" or "Haiku".
    let method: String
}

/// The scores both searches share: an exact label beats a label that starts the text, which beats one inside it.
nonisolated private enum TargetLabelMatch {
    static func normalized(_ text: String) -> String {
        var normalizedText = text
            .folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "\"'“”‘’"))
        for suffix in ["…", "...", ":"] where normalizedText.hasSuffix(suffix) {
            normalizedText = String(normalizedText.dropLast(suffix.count)).trimmingCharacters(in: .whitespaces)
        }
        return normalizedText.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// The label's range in `text` as whole words, if it's there.
    static func wholeWordRange(of label: String, in text: String) -> Range<String.Index>? {
        var searchStart = text.startIndex
        while let foundRange = text.range(of: label, options: [.caseInsensitive, .diacriticInsensitive], range: searchStart..<text.endIndex) {
            let startsWord = foundRange.lowerBound == text.startIndex || !text[text.index(before: foundRange.lowerBound)].isLetterOrDigit
            let endsWord = foundRange.upperBound == text.endIndex || !text[foundRange.upperBound].isLetterOrDigit
            if startsWord && endsWord { return foundRange }
            searchStart = text.index(after: foundRange.lowerBound)
        }
        return nil
    }

    /// 0 when it doesn't match.
    static func score(text: String, normalizedLabel: String) -> Int {
        let normalizedText = normalized(text)
        guard !normalizedText.isEmpty, !normalizedLabel.isEmpty else { return 0 }
        if normalizedText == normalizedLabel { return 100 }
        // Long text that merely mentions the label (a paragraph) isn't the control.
        guard normalizedText.count <= max(40, normalizedLabel.count * 4),
              let foundRange = wholeWordRange(of: normalizedLabel, in: normalizedText) else { return 0 }
        return foundRange.lowerBound == normalizedText.startIndex ? 60 : 40
    }
}

private extension Character {
    nonisolated var isLetterOrDigit: Bool { isLetter || isNumber }
}

// MARK: - 1. Accessibility

nonisolated enum AccessibilityTargetSearch {
    private static let maximumElementCount = 4000
    private static let maximumChildrenPerElement = 300
    private static let timeBudgetSeconds: TimeInterval = 0.8
    private static let interactiveRoles: Set<String> = [
        "AXButton", "AXMenuBarItem", "AXMenuItem", "AXMenuButton", "AXPopUpButton", "AXCheckBox",
        "AXRadioButton", "AXTab", "AXLink", "AXTextField", "AXComboBox", "AXCell", "AXRow", "AXDisclosureTriangle",
    ]

    /// The app the user is working in: the frontmost one, or, when that's Cognify
    /// (its window is in front), the app owning the topmost normal window that isn't Cognify's.
    @MainActor
    static func userApplicationProcessID() -> pid_t? {
        let cognifyProcessID = ProcessInfo.processInfo.processIdentifier
        if let frontmostApplication = NSWorkspace.shared.frontmostApplication,
           frontmostApplication.processIdentifier != cognifyProcessID {
            return frontmostApplication.processIdentifier
        }
        let windowList = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        for windowInfo in windowList {
            guard (windowInfo[kCGWindowLayer as String] as? Int) == 0,
                  let ownerProcessID = windowInfo[kCGWindowOwnerPID as String] as? pid_t,
                  ownerProcessID != cognifyProcessID else { continue }
            return ownerProcessID
        }
        return nil
    }

    private struct PendingElement {
        let element: AXUIElement
        let isInFocusedWindow: Bool
        let descends: Bool
    }

    /// Runs off the main thread (each attribute read is a call into the other app).
    /// `screenFrames` and `primaryScreenHeight` come from NSScreen, read on the main thread.
    static func find(label: String, inProcess processID: pid_t, screenFrames: [CGRect], primaryScreenHeight: CGFloat) -> FoundGuideTarget? {
        let normalizedLabel = TargetLabelMatch.normalized(label)
        guard !normalizedLabel.isEmpty else { return nil }
        let application = AXUIElementCreateApplication(processID)
        AXUIElementSetMessagingTimeout(application, 0.3)

        var pendingElements: [PendingElement] = []
        let focusedWindow: AXUIElement? = copyAttribute(application, kAXFocusedWindowAttribute)
        if let focusedWindow { pendingElements.append(PendingElement(element: focusedWindow, isInFocusedWindow: true, descends: true)) }
        let windows: [AXUIElement] = copyAttribute(application, kAXWindowsAttribute) ?? []
        for window in windows where focusedWindow.map({ !CFEqual($0, window) }) ?? true {
            // A minimized window's controls aren't on screen, even if their frames say so.
            let isMinimized: Bool = copyAttribute(window, kAXMinimizedAttribute) ?? false
            if isMinimized { continue }
            pendingElements.append(PendingElement(element: window, isInFocusedWindow: false, descends: true))
        }
        // The menu bar's top items ("File", "View"); their closed menus aren't on screen.
        if let menuBar: AXUIElement = copyAttribute(application, kAXMenuBarAttribute) {
            let menuBarItems: [AXUIElement] = copyAttribute(menuBar, kAXChildrenAttribute) ?? []
            pendingElements += menuBarItems.map { PendingElement(element: $0, isInFocusedWindow: false, descends: false) }
        }

        let deadline = Date().addingTimeInterval(timeBudgetSeconds)
        var visitedCount = 0
        var nextIndex = 0
        var best: (score: Int, area: CGFloat, point: CGPoint, frame: CGRect)?
        let attributeNames = [kAXRoleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXPositionAttribute, kAXSizeAttribute, kAXChildrenAttribute] as CFArray

        while nextIndex < pendingElements.count, visitedCount < maximumElementCount, Date() < deadline {
            let pending = pendingElements[nextIndex]
            nextIndex += 1
            visitedCount += 1
            var valuesArray: CFArray?
            guard AXUIElementCopyMultipleAttributeValues(pending.element, attributeNames, [], &valuesArray) == .success,
                  let values = valuesArray as? [AnyObject], values.count == 7 else { continue }

            let role = values[0] as? String ?? ""
            let texts = [values[1] as? String, values[2] as? String, values[3] as? String].compactMap { $0 }
            let textScore = texts.map { TargetLabelMatch.score(text: $0, normalizedLabel: normalizedLabel) }.max() ?? 0
            if textScore > 0,
               let topLeft = axValue(values[4], as: CGPoint.self, type: .cgPoint),
               let size = axValue(values[5], as: CGSize.self, type: .cgSize),
               size.width > 1, size.height > 1 {
                // Accessibility frames are top-left based from the primary display's top.
                let center = CGPoint(x: topLeft.x + size.width / 2, y: primaryScreenHeight - (topLeft.y + size.height / 2))
                if let screenFrame = screenFrames.first(where: { $0.contains(center) }) {
                    let score = textScore + (interactiveRoles.contains(role) ? 10 : 0) + (pending.isInFocusedWindow ? 5 : 0)
                    let area = size.width * size.height
                    // Ties go to the smaller element: the button rather than the toolbar holding it.
                    if best == nil || score > best!.score || (score == best!.score && area < best!.area) {
                        best = (score, area, center, screenFrame)
                    }
                }
            }
            if pending.descends, let children = values[6] as? [AXUIElement] {
                for child in children.prefix(maximumChildrenPerElement) {
                    pendingElements.append(PendingElement(element: child, isInFocusedWindow: pending.isInFocusedWindow, descends: true))
                }
            }
        }
        guard let best else { return nil }
        return FoundGuideTarget(globalPoint: best.point, displayFrame: best.frame, method: "accessibility")
    }

    private static func copyAttribute<Value>(_ element: AXUIElement, _ attributeName: String) -> Value? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attributeName as CFString, &value) == .success else { return nil }
        return value as? Value
    }

    private static func axValue<Value>(_ object: AnyObject, as _: Value.Type, type: AXValueType) -> Value? {
        guard CFGetTypeID(object) == AXValueGetTypeID() else { return nil }
        let axValue = object as! AXValue
        guard AXValueGetType(axValue) == type else { return nil }
        let pointer = UnsafeMutablePointer<Value>.allocate(capacity: 1)
        defer { pointer.deallocate() }
        guard AXValueGetValue(axValue, type, pointer) else { return nil }
        return pointer.pointee
    }
}

// MARK: - 2. On-device text recognition

nonisolated enum TextRecognitionTargetSearch {
    /// Reads the capture's staged images (the mouse's display first). Runs off the main thread.
    static func find(label: String, in screenSet: CapturedScreenSet) -> FoundGuideTarget? {
        let normalizedLabel = TargetLabelMatch.normalized(label)
        guard !normalizedLabel.isEmpty else { return nil }
        var best: (score: Int, lineLength: Int, point: CGPoint, frame: CGRect)?
        let displays = screenSet.displays.sorted { $0.isCursorDisplay && !$1.isCursorDisplay }

        for display in displays {
            guard let imageSource = CGImageSourceCreateWithURL(URL(fileURLWithPath: display.stagedFilePath) as CFURL, nil),
                  let image = CGImageSourceCreateImageAtIndex(imageSource, 0, nil) else { continue }
            let textRequest = VNRecognizeTextRequest()
            textRequest.recognitionLevel = .accurate
            // Labels are often single words or names; correction "fixes" them.
            textRequest.usesLanguageCorrection = false
            do {
                try VNImageRequestHandler(cgImage: image).perform([textRequest])
            } catch {
                continue
            }
            let displayFrame = CGRect(x: display.frame.x, y: display.frame.y, width: display.frame.width, height: display.frame.height)
            for observation in textRequest.results ?? [] {
                guard let candidate = observation.topCandidates(1).first else { continue }
                let line = candidate.string
                let lineScore = TargetLabelMatch.score(text: line, normalizedLabel: normalizedLabel)
                guard lineScore > 0 else { continue }
                // The label's own box within the line, not the whole line's.
                let labelBox = TargetLabelMatch.wholeWordRange(of: normalizedLabel, in: line)
                    .flatMap { try? candidate.boundingBox(for: $0)?.boundingBox } ?? observation.boundingBox
                // Vision's boxes are normalized with a bottom-left origin, like AppKit.
                let point = CGPoint(
                    x: displayFrame.minX + labelBox.midX * displayFrame.width,
                    y: displayFrame.minY + labelBox.midY * displayFrame.height
                )
                if best == nil || lineScore > best!.score || (lineScore == best!.score && line.count < best!.lineLength) {
                    best = (lineScore, line.count, point, displayFrame)
                }
            }
            // The mouse's display had an exact match: no need to read the others.
            if let best, best.score == 100 { break }
        }
        guard let best else { return nil }
        return FoundGuideTarget(globalPoint: best.point, displayFrame: best.frame, method: "text recognition")
    }
}
