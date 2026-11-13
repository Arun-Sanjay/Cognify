//
//  FullWindowNavigation.swift
//  Cognify
//
//  Where the full window is looking (Cognify Phase 1's shell; plan §7). The
//  sidebar lists, top to bottom: Today, Learn, Map and Practice; the Library
//  (subjects, each with its chats); then the chats outside a subject; and
//  Settings at the bottom. The detail pane shows one destination at a time.
//
//  Kept out of CompanionCoordinator on purpose: the coordinator is the one
//  source of truth for chats, voice and the active chat, and which screen
//  the window happens to show is neither. The window's controller owns this
//  model, so it can bring the conversation up when the island pops out into
//  the window, and so it knows whether the conversation is on screen (only
//  then do replies count as read in the window).
//
//  "Subjects" in everything the user reads; "project" in code and storage
//  (ProjectSummary, projectId, ~/Documents/Cognify/projects), unchanged.
//

import Foundation
import SwiftUI

/// One thing the full window's detail pane can show.
enum FullWindowDestination: Hashable {
    /// The day's session, reviews, streak and progress (Phase 6).
    case today
    /// The tutor session (Phase 5).
    case learn
    /// The student's knowledge graph (Phase 2).
    case map
    /// Free practice by skill (Phase 3).
    case practice
    /// A subject's page in the Library: the project's instructions, lessons, materials and chats.
    case subject(projectID: String)
    /// The active chat's conversation (with its canvas and guide).
    case conversation

    /// The four screens at the top of the sidebar, in order.
    static let screens: [FullWindowDestination] = [.today, .learn, .map, .practice]

    /// What the sidebar row and the window title say.
    var title: String {
        switch self {
        case .today: "Today"
        case .learn: "Learn"
        case .map: "Map"
        case .practice: "Practice"
        case .subject: "Subject"
        case .conversation: "Chats"
        }
    }

    var systemImageName: String {
        switch self {
        case .today: "sun.max"
        case .learn: "graduationcap"
        case .map: "point.3.connected.trianglepath.dotted"
        case .practice: "pencil.and.list.clipboard"
        case .subject: "books.vertical"
        case .conversation: "bubble.left.and.bubble.right"
        }
    }

    /// The kind of screen, ignoring which subject: two subjects' pages are
    /// the same view with a different project, so switching between them
    /// doesn't rebuild it (ProjectPageView saves the previous one's typing on
    /// the change), while switching kinds cross-fades.
    var screenKind: String {
        switch self {
        case .subject: "subject"
        default: storageValue
        }
    }

    /// How it's remembered between launches ("today", "subject:<projectId>", "conversation").
    var storageValue: String {
        switch self {
        case .today: "today"
        case .learn: "learn"
        case .map: "map"
        case .practice: "practice"
        case .subject(let projectID): "subject:\(projectID)"
        case .conversation: "conversation"
        }
    }

    init?(storageValue: String) {
        switch storageValue {
        case "today": self = .today
        case "learn": self = .learn
        case "map": self = .map
        case "practice": self = .practice
        case "conversation": self = .conversation
        default:
            let subjectPrefix = "subject:"
            guard storageValue.hasPrefix(subjectPrefix) else { return nil }
            let projectID = String(storageValue.dropFirst(subjectPrefix.count))
            guard !projectID.isEmpty else { return nil }
            self = .subject(projectID: projectID)
        }
    }
}

/// The full window's current destination, remembered between launches.
@MainActor
final class FullWindowNavigation: ObservableObject {
    static let destinationDefaultsKey = "fullWindowDestination"
    /// Screens cross-fade into each other this fast: a change of place, not a
    /// motion to follow (it's only opacity, so Reduce Motion keeps it too).
    static let destinationChangeAnimation = Animation.easeInOut(duration: 0.18)

    @Published private(set) var destination: FullWindowDestination {
        didSet { userDefaults.set(destination.storageValue, forKey: Self.destinationDefaultsKey) }
    }

    private let userDefaults: UserDefaults
    /// The last learning window request followed (LearningController.windowRequest
    /// keeps its latest one around, so a window that appears again would otherwise follow it again).
    private var followedLearningRequestID: UUID?

    /// A first launch opens on Today, the top of the sidebar; after that the
    /// window opens where it was left.
    init(userDefaults: UserDefaults = .standard) {
        self.userDefaults = userDefaults
        destination = userDefaults.string(forKey: Self.destinationDefaultsKey)
            .flatMap(FullWindowDestination.init(storageValue:)) ?? .today
    }

    /// Whether the detail pane shows the conversation (the controller counts
    /// replies as read only then).
    var isShowingConversation: Bool { destination == .conversation }

    /// The subject whose page is shown, or nil.
    var shownProjectPageID: String? {
        if case .subject(let projectID) = destination { return projectID }
        return nil
    }

    func show(_ newDestination: FullWindowDestination) {
        guard newDestination != destination else { return }
        withAnimation(Self.destinationChangeAnimation) {
            destination = newDestination
        }
    }

    func showConversation() { show(.conversation) }

    func showSubject(projectID: String) { show(.subject(projectID: projectID)) }

    /// True the first time a learning window request is seen, false after.
    func takeLearningRequest(_ requestID: UUID) -> Bool {
        guard requestID != followedLearningRequestID else { return false }
        followedLearningRequestID = requestID
        return true
    }
}
