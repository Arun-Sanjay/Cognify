//
//  ReminderScheduler.swift
//  Cognify
//
//  The daily reminder (plan §8 item 7, "a notification digest"): once a day
//  at the time the student picks, what's due and how long it takes ("3
//  reviews due, about 9 minutes"). Off until they turn it on in Settings →
//  Reminders; that switch is the only place Cognify asks for notifications,
//  never at launch. Clicking a reminder opens Today.
//
//  The words come from the widget's snapshot (ReminderDigest.swift), so the
//  reminder and the widget always agree. A week of reminders is scheduled
//  ahead (one UNCalendarNotificationTrigger a day, each with its own words),
//  so they keep coming while Cognify is closed; every change to Today's
//  summary replaces them (HabitsServices calls `update(snapshot:)`).
//
//  Notifications share one delegate per app, and ProjectsSession's prep
//  notifications already set theirs. `installNotificationDelegate` puts a
//  delegate in front that keeps the reminders' clicks and hands everything
//  else to the one it found, unchanged.
//

import AppKit
import Foundation
import Observation
import UserNotifications

@MainActor
@Observable
final class ReminderScheduler {
    static let enabledDefaultsKey = "dailyReminderEnabled"
    static let minutesAfterMidnightDefaultsKey = "dailyReminderMinutesAfterMidnight"
    /// 6 pm: after school or college, before the evening's gone.
    static let defaultMinutesAfterMidnight = 18 * 60
    static let requestIdentifierPrefix = "cognify.daily-reminder."
    static let threadIdentifier = "cognify-daily-reminder"

    private(set) var isEnabled: Bool
    private(set) var minutesAfterMidnight: Int
    private(set) var authorization: ReminderAuthorization = .notChecked
    private(set) var isAskingPermission = false
    /// The next reminder that's set (Settings shows its words), nil when none is.
    private(set) var nextReminder: ScheduledReminder?
    /// Whether a snapshot of Today has arrived yet (without one there's nothing to say).
    private(set) var hasSnapshot = false

    @ObservationIgnored private let userDefaults: UserDefaults
    @ObservationIgnored private var latestSnapshot: WidgetSnapshot?
    @ObservationIgnored private var schedulingTask: Task<Void, Never>?
    /// Held here: the notification centre keeps its delegate weakly.
    @ObservationIgnored private var notificationDelegate: ReminderNotificationCenterDelegate?

    /// UNUserNotificationCenter only works for an app bundle; outside one (a
    /// snapshot program, a check) it raises, so nothing here touches it there.
    let canUseNotifications = Bundle.main.bundleURL.pathExtension == "app" && Bundle.main.bundleIdentifier != nil

    init(userDefaults: UserDefaults = .standard) {
        self.userDefaults = userDefaults
        isEnabled = userDefaults.bool(forKey: Self.enabledDefaultsKey)
        minutesAfterMidnight = (userDefaults.object(forKey: Self.minutesAfterMidnightDefaultsKey) as? Int) ?? Self.defaultMinutesAfterMidnight
    }

    // MARK: - Settings

    /// Settings' switch. Turning it on asks macOS for notifications the first
    /// time (the one prompt); off removes every reminder that's set.
    func setEnabled(_ enabled: Bool) async {
        isEnabled = enabled
        userDefaults.set(enabled, forKey: Self.enabledDefaultsKey)
        if enabled { await askForPermissionIfNotYetAsked() }
        reschedule()
    }

    /// The reminder's time on `day`, for Settings' time picker.
    func reminderTime(on day: Date = Date(), calendar: Calendar = .current) -> Date {
        calendar.date(bySettingHour: minutesAfterMidnight / 60, minute: minutesAfterMidnight % 60, second: 0, of: day) ?? day
    }

    func setReminderTime(_ time: Date, calendar: Calendar = .current) {
        let components = calendar.dateComponents([.hour, .minute], from: time)
        let newMinutesAfterMidnight = (components.hour ?? 18) * 60 + (components.minute ?? 0)
        guard newMinutesAfterMidnight != minutesAfterMidnight else { return }
        minutesAfterMidnight = newMinutesAfterMidnight
        userDefaults.set(newMinutesAfterMidnight, forKey: Self.minutesAfterMidnightDefaultsKey)
        reschedule()
    }

    /// Reads what macOS allows, without asking (Settings calls it when it
    /// shows, and HabitsServices when Cognify becomes active). Notifications
    /// just allowed in System Settings, with the reminder on: the week of
    /// reminders is set now (turned on while they were off, nothing was).
    func refreshAuthorization() async {
        guard canUseNotifications else {
            authorization = .unavailable
            return
        }
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        let previousAuthorization = authorization
        authorization = switch settings.authorizationStatus {
        case .notDetermined: .notAsked
        case .authorized, .provisional, .ephemeral: .allowed
        case .denied: .denied
        @unknown default: .denied
        }
        if ReminderAuthorization.needsRemindersSetAgain(from: previousAuthorization, to: authorization, isEnabled: isEnabled) {
            CognifyDebugLog.write("🔔 Notifications are allowed now: setting the week's reminders")
            reschedule()
        }
    }

    /// System Settings › Notifications, at Cognify's page.
    func openNotificationSettings() {
        let bundleIdentifier = Bundle.main.bundleIdentifier ?? "com.arunsanjay.cognify"
        if let settingsURL = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(bundleIdentifier)") {
            NSWorkspace.shared.open(settingsURL)
        }
    }

    private func askForPermissionIfNotYetAsked() async {
        await refreshAuthorization()
        guard authorization == .notAsked else { return }
        isAskingPermission = true
        defer { isAskingPermission = false }
        do {
            let isAllowed = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
            CognifyDebugLog.write("🔔 Reminders \(isAllowed ? "allowed" : "not allowed")")
        } catch {
            CognifyDebugLog.write("🔔 Couldn't ask for notifications: \(error.localizedDescription)")
        }
        await refreshAuthorization()
    }

    // MARK: - Scheduling

    /// Today's summary changed: the reminders get its words.
    func update(snapshot: WidgetSnapshot) {
        hasSnapshot = true
        // The week ahead is already set with these words.
        if let latestSnapshot, latestSnapshot.sameContent(as: snapshot) { return }
        latestSnapshot = snapshot
        reschedule()
    }

    /// Works out the next reminder again (Settings shows it; today's may have fired since).
    func refreshNextReminder() {
        nextReminder = plannedReminders().first
    }

    private func plannedReminders() -> [ScheduledReminder] {
        guard isEnabled else { return [] }
        return ReminderPlan.reminders(from: latestSnapshot, after: Date(), minutesAfterMidnight: minutesAfterMidnight, calendar: .current)
    }

    /// Replaces the reminders that are set with the plan for the coming week
    /// (none while it's off, or until macOS allows notifications).
    func reschedule() {
        let plannedReminders = plannedReminders()
        nextReminder = plannedReminders.first
        guard canUseNotifications else { return }
        // Only the newest plan lands: an older one still being written stops,
        // and this one waits for it, so an older request can't land after it.
        let olderSchedulingTask = schedulingTask
        olderSchedulingTask?.cancel()
        let snapshotDueNow = latestSnapshot?.dueReviewCount(at: Date()) ?? 0
        schedulingTask = Task { [weak self] in
            await olderSchedulingTask?.value
            await self?.replaceScheduledReminders(with: plannedReminders, dueReviewCountNow: snapshotDueNow)
        }
    }

    private func replaceScheduledReminders(with plannedReminders: [ScheduledReminder], dueReviewCountNow: Int) async {
        let notificationCenter = UNUserNotificationCenter.current()
        let pendingIdentifiers = await notificationCenter.pendingNotificationRequests()
            .map(\.identifier)
            .filter { $0.hasPrefix(Self.requestIdentifierPrefix) }
        notificationCenter.removePendingNotificationRequests(withIdentifiers: pendingIdentifiers)
        removeDeliveredRemindersThatNoLongerHold(notificationCenter, dueReviewCountNow: dueReviewCountNow, deliveredNotifications: await notificationCenter.deliveredNotifications())

        guard !Task.isCancelled, !plannedReminders.isEmpty else { return }
        let authorizationStatus = await notificationCenter.notificationSettings().authorizationStatus
        guard authorizationStatus == .authorized || authorizationStatus == .provisional else { return }
        let calendar = Calendar.current
        for plannedReminder in plannedReminders {
            guard !Task.isCancelled else { return }
            let content = UNMutableNotificationContent()
            content.title = plannedReminder.digest.title
            content.body = plannedReminder.digest.body
            content.sound = .default
            content.threadIdentifier = Self.threadIdentifier
            content.userInfo = [ReminderNotificationCenterDelegate.linkUserInfoKey: HabitsLink.today.url.absoluteString]
            let fireComponents = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: plannedReminder.fireDate)
            let request = UNNotificationRequest(
                identifier: Self.requestIdentifierPrefix + WidgetSnapshot.dayString(for: plannedReminder.fireDate, calendar: calendar),
                content: content,
                trigger: UNCalendarNotificationTrigger(dateMatching: fireComponents, repeats: false)
            )
            do {
                try await notificationCenter.add(request)
            } catch {
                CognifyDebugLog.write("🔔 Couldn't set a reminder: \(error.localizedDescription)")
            }
        }
    }

    /// An earlier day's reminder is out of date by now, and today's once
    /// nothing is due any more (its reviews are done): they leave Notification Center.
    private func removeDeliveredRemindersThatNoLongerHold(
        _ notificationCenter: UNUserNotificationCenter,
        dueReviewCountNow: Int,
        deliveredNotifications: [UNNotification]
    ) {
        let todayIdentifier = Self.requestIdentifierPrefix + WidgetSnapshot.dayString(for: Date(), calendar: .current)
        let outdatedIdentifiers = deliveredNotifications
            .map(\.request.identifier)
            .filter { $0.hasPrefix(Self.requestIdentifierPrefix) && ($0 != todayIdentifier || dueReviewCountNow == 0) }
        notificationCenter.removeDeliveredNotifications(withIdentifiers: outdatedIdentifiers)
    }

    // MARK: - Clicks

    /// Puts the reminders' delegate in front of the one already set (prep's).
    /// Called once at launch, before a click on a notification can arrive.
    func installNotificationDelegate(openLink: @escaping @MainActor (HabitsLink) -> Void) {
        guard canUseNotifications, notificationDelegate == nil else { return }
        let notificationCenter = UNUserNotificationCenter.current()
        let reminderDelegate = ReminderNotificationCenterDelegate(forwardingTo: notificationCenter.delegate, openLink: openLink)
        notificationDelegate = reminderDelegate
        notificationCenter.delegate = reminderDelegate
    }
}

/// The notification centre's delegate: a reminder's click opens its link
/// (Today); any other notification (prep's) goes to the delegate that was
/// there before, as if this one weren't here. UNUserNotificationCenter calls
/// it on a queue of its own, so it isn't on the main actor; the link is
/// opened on the main actor.
nonisolated final class ReminderNotificationCenterDelegate: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    static let linkUserInfoKey = "cognifyLink"

    /// Set once in init and never changed (hence @unchecked Sendable). Weak:
    /// its owner (ProjectsSession's PrepNotifier) keeps it.
    private weak var forwardingDelegate: (any UNUserNotificationCenterDelegate)?
    private let openLinkOnMainActor: @MainActor (HabitsLink) -> Void

    init(forwardingTo forwardingDelegate: (any UNUserNotificationCenterDelegate)?, openLink: @escaping @MainActor (HabitsLink) -> Void) {
        self.forwardingDelegate = forwardingDelegate
        openLinkOnMainActor = openLink
    }

    static func link(in notification: UNNotification) -> HabitsLink? {
        guard let linkText = notification.request.content.userInfo[linkUserInfoKey] as? String,
              let linkURL = URL(string: linkText) else { return nil }
        return HabitsLink(url: linkURL)
    }

    /// Shown even while Cognify is the active app (the full window is often open).
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void
    ) {
        if Self.link(in: notification) == nil,
           forwardingDelegate?.userNotificationCenter?(center, willPresent: notification, withCompletionHandler: completionHandler) != nil {
            return
        }
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping @Sendable () -> Void
    ) {
        guard let link = Self.link(in: response.notification) else {
            if forwardingDelegate?.userNotificationCenter?(center, didReceive: response, withCompletionHandler: completionHandler) == nil {
                completionHandler()
            }
            return
        }
        completionHandler()
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let openLink = openLinkOnMainActor
        Task { @MainActor in openLink(link) }
    }
}
