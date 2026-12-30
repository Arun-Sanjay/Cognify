//
//  HabitsCases.swift
//  cognify-ui-snapshots
//
//  Phase 6's habits (swift-habits): the Today widget in both sizes and every
//  state, the daily reminder's words, and Settings' new sections
//  (Reminders, Exam, Your data). Widgets are CognifyTodayWidgetView drawn
//  straight from WidgetSnapshot.sample(…) (LearningSampleData) at the
//  sample's moment (13 Nov 2026, 9:00 in India), on a stand-in of the
//  widget's background; Settings' Form, toggles, pickers and text fields are
//  AppKit and don't draw offscreen, so their rows are stand-ins around the
//  real pieces (SettingsReminderPreview, SettingsExamCountdownRow,
//  SettingsDataResultRow, SettingsNoticeBanner).
//
//  Settings → Language (voice-language, Phase 7): the language list, the
//  Preview line, the English stage in words and the tutor's suggestion are
//  the real pieces; only the stage menu (an AppKit pop-up) and the "Move
//  toward English" switch are stand-ins. Also drawn: the line said while a
//  tutor session in another language runs in the chat on screen, and the
//  reminder that's on while macOS has never been asked about notifications.
//

import SwiftUI

func habitsSnapshotCases() -> [UISnapshotCase] {
    [
        UISnapshotCase("habits-widget-small", size: CGSize(width: 820, height: 470)) { HabitsSmallWidgetSheet() },
        UISnapshotCase("habits-widget-medium", size: CGSize(width: 820, height: 690)) { HabitsMediumWidgetSheet() },
        UISnapshotCase("habits-reminder-digests", size: CGSize(width: 620, height: 560)) { HabitsReminderDigestSheet() },
        UISnapshotCase("habits-settings-sections", size: CGSize(width: 620, height: 1300)) { HabitsSettingsSheet() },
        UISnapshotCase("habits-settings-language", size: CGSize(width: 620, height: 1180)) { HabitsSettingsLanguageSheet() },
        UISnapshotCase("habits-settings-language-states", size: CGSize(width: 620, height: 2150)) { HabitsSettingsLanguageStatesSheet() },
        UISnapshotCase("habits-settings-language-problems", size: CGSize(width: 620, height: 1180)) { HabitsSettingsLanguageProblemsSheet() },
    ]
}

// MARK: - Sample states

/// The sample widget snapshots, one per state the widget shows.
private enum HabitsSampleSnapshots {
    static let moment = WidgetSnapshot.sampleMoment
    static let calendar = WidgetSnapshot.sampleCalendar

    /// Placed, three reviews due, today's session planned, studied today.
    static var reviewsDue: WidgetSnapshot { WidgetSnapshot.sample() }

    /// Placed, nothing due yet, today's session planned, not studied yet today.
    static var sessionReady: WidgetSnapshot {
        var snapshot = WidgetSnapshot.sample(activeToday: false)
        snapshot.reviews.dueCount = 0
        snapshot.reviews.dueSkillNames = []
        snapshot.reviews.dueDates = snapshot.reviews.dueDates.filter { $0 > moment }
        return snapshot
    }

    static var allCaughtUp: WidgetSnapshot {
        var snapshot = WidgetSnapshot.sample(hero: TodayHero(
            state: .allCaughtUp,
            estimatedMinutes: nil,
            planPreview: [],
            placementAnsweredCount: nil,
            placementAboutTotal: nil,
            nextReviewAt: "2026-11-14T08:00:00.000Z",
            message: nil
        ))
        snapshot.reviews.dueCount = 0
        snapshot.reviews.dueSkillNames = []
        snapshot.reviews.dueDates = snapshot.reviews.dueDates.filter { $0 > moment }
        return snapshot
    }

    static var placementInProgress: WidgetSnapshot { WidgetSnapshot.sample(hero: LearningSampleData.heroPlacementInProgress) }
    static var pickRoute: WidgetSnapshot { WidgetSnapshot.sample(hero: LearningSampleData.heroNeedsRoute) }
    static var preparing: WidgetSnapshot { WidgetSnapshot.sample(hero: LearningSampleData.heroGraphNotReady) }
    static var placementTest: WidgetSnapshot {
        WidgetSnapshot.sample(hero: TodayHero(state: .needsPlacement, estimatedMinutes: nil, planPreview: [], placementAnsweredCount: nil, placementAboutTotal: nil, nextReviewAt: nil, message: nil))
    }

    /// The next morning, the app closed since: the reviews due by then, today's ring open, yesterday's plan's minutes gone.
    static var nextMorning: Date { moment.addingTimeInterval(24 * 3600) }
}

/// A widget as the desktop shows it: its background, rounded, with WidgetKit's margins.
private struct HabitsWidgetFrame: View {
    let snapshot: WidgetSnapshot?
    let size: CognifyTodayWidgetSize
    var date: Date = HabitsSampleSnapshots.moment

    var body: some View {
        CognifyTodayWidgetView(snapshot: snapshot, size: size, date: date, calendar: HabitsSampleSnapshots.calendar, linksHalves: false)
            .padding(16)
            .frame(width: size.pointSize.width, height: size.pointSize.height)
            .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(CognifyDesign.Palette.surface1))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
            .environment(\.colorScheme, .dark)
    }
}

// MARK: - Widgets

private struct HabitsSmallWidgetSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Today widget, small: placed (sample data), then the other states")
            HStack(alignment: .top, spacing: 26) {
                SnapshotLabeled("3 reviews due") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.reviewsDue, size: .small) }
                SnapshotLabeled("nothing due, session ready") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.sessionReady, size: .small) }
                SnapshotLabeled("all caught up") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.allCaughtUp, size: .small) }
                SnapshotLabeled("next morning, app closed") {
                    HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.reviewsDue, size: .small, date: HabitsSampleSnapshots.nextMorning)
                }
            }
            HStack(alignment: .top, spacing: 26) {
                SnapshotLabeled("placement in progress") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.placementInProgress, size: .small) }
                SnapshotLabeled("no route yet") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.pickRoute, size: .small) }
                SnapshotLabeled("graph still being written") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.preparing, size: .small) }
                SnapshotLabeled("no snapshot yet") { HabitsWidgetFrame(snapshot: nil, size: .small) }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private struct HabitsMediumWidgetSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Today widget, medium: reviews on the left, the session and the streak on the right")
            HStack(alignment: .top, spacing: 26) {
                SnapshotLabeled("3 reviews due, studied today") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.reviewsDue, size: .medium) }
                SnapshotLabeled("nothing due, session ready") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.sessionReady, size: .medium) }
            }
            HStack(alignment: .top, spacing: 26) {
                SnapshotLabeled("all caught up") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.allCaughtUp, size: .medium) }
                SnapshotLabeled("next morning, app closed") {
                    HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.reviewsDue, size: .medium, date: HabitsSampleSnapshots.nextMorning)
                }
            }
            HStack(alignment: .top, spacing: 26) {
                SnapshotLabeled("placement test not taken") { HabitsWidgetFrame(snapshot: HabitsSampleSnapshots.placementTest, size: .medium) }
                SnapshotLabeled("no snapshot yet") { HabitsWidgetFrame(snapshot: nil, size: .medium) }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

// MARK: - Reminder

/// The reminder's words in each state, on a stand-in of a macOS notification banner.
private struct HabitsReminderDigestSheet: View {
    private struct Example: Identifiable {
        let id: String
        let snapshot: WidgetSnapshot
        let fireDate: Date
    }

    /// At 6 pm on the sample day (the default time), and the next evening.
    private var examples: [Example] {
        let evening = HabitsSampleSnapshots.moment.addingTimeInterval(9 * 3600)
        func real(_ snapshot: WidgetSnapshot) -> WidgetSnapshot {
            var realSnapshot = snapshot
            // The digest never speaks for sample data; here it's only to show the words.
            realSnapshot.isSample = false
            return realSnapshot
        }
        return [
            Example(id: "3 reviews due, studied today", snapshot: real(HabitsSampleSnapshots.reviewsDue), fireDate: evening),
            Example(id: "reviews due, not studied yet", snapshot: real(WidgetSnapshot.sample(activeToday: false)), fireDate: evening),
            Example(id: "nothing due, session ready", snapshot: real(HabitsSampleSnapshots.sessionReady), fireDate: evening),
            Example(id: "next evening, app closed since", snapshot: real(HabitsSampleSnapshots.sessionReady), fireDate: evening.addingTimeInterval(24 * 3600)),
            Example(id: "placement in progress", snapshot: real(HabitsSampleSnapshots.placementInProgress), fireDate: evening),
            Example(id: "no route yet", snapshot: real(HabitsSampleSnapshots.pickRoute), fireDate: evening),
            Example(id: "all caught up", snapshot: real(HabitsSampleSnapshots.allCaughtUp), fireDate: evening),
        ]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SnapshotSectionTitle("Daily reminder at 6:00 PM: what it says in each state (sample data)")
            ForEach(examples) { example in
                HStack(alignment: .top, spacing: 14) {
                    Text(example.id)
                        .font(CognifyDesign.Typography.meta)
                        .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                        .frame(width: 150, alignment: .leading)
                    if let digest = ReminderDigest.make(from: example.snapshot, at: example.fireDate, calendar: HabitsSampleSnapshots.calendar) {
                        notificationBanner(digest)
                    } else {
                        Text("No reminder that day")
                            .font(CognifyDesign.Typography.body)
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                            .padding(.vertical, 12)
                    }
                }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func notificationBanner(_ digest: ReminderDigest) -> some View {
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 7, style: .continuous)
                .fill(CognifyDesign.Palette.notchBlack)
                .overlay(
                    Circle()
                        .fill(AngularGradient(colors: CognifyDesign.Palette.spectrum + [CognifyDesign.Palette.spectrumIndigo], center: .center))
                        .frame(width: 12, height: 12)
                )
                .frame(width: 30, height: 30)
            VStack(alignment: .leading, spacing: 2) {
                Text(digest.title)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                Text(digest.body)
                    .font(.system(size: 13))
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(10)
        .frame(width: 380, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color(hex: 0x2A2A31)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(CognifyDesign.Palette.strongHairline, lineWidth: 1))
    }
}

// MARK: - Settings

/// Settings' new sections on stand-ins of the grouped form (the Form, its
/// toggle, pickers and text field are AppKit and can't be drawn offscreen).
private struct HabitsSettingsSheet: View {
    private var nextReminder: ScheduledReminder? {
        var snapshot = WidgetSnapshot.sample(activeToday: false)
        snapshot.isSample = false
        return ReminderPlan.reminders(
            from: snapshot,
            after: HabitsSampleSnapshots.moment,
            minutesAfterMidnight: ReminderScheduler.defaultMinutesAfterMidnight,
            calendar: HabitsSampleSnapshots.calendar
        ).first
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SnapshotSectionTitle("Settings' new sections, their pieces: the Form, toggles, pickers and fields are AppKit and don't draw offscreen")
            standInSection("Reminders", footer: "Once a day at your time: what's due and about how long it takes. Days with nothing to do stay quiet. Clicking the reminder opens Today.") {
                standInRow("Daily reminder") { standInValue("On") }
                standInRow("Time") { standInValue("6:00 PM") }
                SettingsReminderPreview(nextReminder: nextReminder, hasPlan: true, now: HabitsSampleSnapshots.moment, calendar: HabitsSampleSnapshots.calendar)
            }
            standInSection("Reminders, with notifications off", footer: nil) {
                standInRow("Daily reminder") { standInValue("On") }
                SettingsNoticeBanner(
                    meaning: .almost,
                    title: "Notifications are off for Cognify",
                    detail: "Turn on Allow Notifications for Cognify in System Settings, and the reminder starts.",
                    buttonTitle: "Open Notification Settings…",
                    buttonAction: {}
                )
            }
            standInSection("Reminders, on but macOS never asked", footer: nil) {
                standInRow("Daily reminder") { standInValue("On") }
                SettingsNoticeBanner(
                    meaning: .almost,
                    title: "Cognify can't post notifications yet",
                    detail: "macOS asks once whether Cognify may. Say yes, and the reminder starts.",
                    buttonTitle: "Allow Notifications…",
                    buttonAction: {}
                )
            }
            standInSection("Reminders, before Today's summary has arrived", footer: nil) {
                standInRow("Daily reminder") { standInValue("On") }
                SettingsReminderPreview(nextReminder: nil, hasPlan: false, now: HabitsSampleSnapshots.moment)
            }
            standInSection("Exam", footer: "Today counts down the days to it.") {
                SettingsExamCountdownRow(label: "Maths 1 end-sem", dateText: "Tue, 8 Dec 2026", daysLeft: 25)
                standInRow("Date") { standInValue("8 Dec 2026") }
                standInRow("Name") { standInValue("Maths 1 end-sem") }
                HStack {
                    Text("Saved.")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Remove") {}
                    Button("Save") {}
                }
            }
            standInSection("Your data", footer: "Your learning data stays on this Mac. The download is for your course report or your own records.") {
                dataRow(title: "Download my data", detail: "JSON and CSV files: your route, placement, answers, reviews and progress.") {
                    Button("Download My Data…") {}
                }
                dataRow(title: "Erase my learning data", detail: "Deletes it from this Mac. Your chats and subjects stay.") {
                    Button("Erase…", role: .destructive) {}
                }
                dataRow(title: SettingsStartOverWords.title, detail: SettingsStartOverWords.detail) {
                    Button("Start Over…", role: .destructive) {}
                }
                SettingsDataResultRow(result: .downloaded(folderURL: URL(fileURLWithPath: "/Users/student/Downloads/Cognify learning data 2026-11-13"), fileCount: 7)) { _ in }
                SettingsDataResultRow(result: .erased) { _ in }
                SettingsDataResultRow(result: .problem("Downloading your data isn't built yet.")) { _ in }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .tint(CognifyDesign.Palette.accent)
    }

    private func standInSection<Rows: View>(_ title: String, footer: String?, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            SettingsSectionHeader(title)
                .padding(.leading, 10)
            VStack(alignment: .leading, spacing: 12) {
                rows()
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            // About what the grouped form's section looks like on the window's ink.
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.white.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
            if let footer {
                Text(footer)
                    .font(.caption)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .padding(.horizontal, 10)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func standInRow<Trailing: View>(_ title: String, @ViewBuilder trailing: () -> Trailing) -> some View {
        HStack {
            Text(title)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
            Spacer()
            trailing()
        }
    }

    /// A control's value, drawn as a stand-in (the real control is AppKit).
    private func standInValue(_ value: String) -> some View {
        Text(value)
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(CognifyDesign.Palette.secondaryText)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(CognifyDesign.Palette.surface2))
            .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(CognifyDesign.Palette.strongHairline, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
    }

    private func dataRow<Trailing: View>(title: String, detail: String, @ViewBuilder trailing: () -> Trailing) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
            }
            Spacer()
            trailing()
        }
    }
}

// MARK: - Settings → Language

/// A grouped-form section's stand-in (as HabitsSettingsSheet draws them), for the Language sheets.
private struct HabitsStandInSection<Rows: View>: View {
    let title: String
    var caption: String?
    var footer: String?
    @ViewBuilder let rows: () -> Rows

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let caption {
                Text(caption)
                    .font(CognifyDesign.Typography.meta)
                    .foregroundStyle(CognifyDesign.Palette.tertiaryText)
                    .padding(.leading, 10)
            }
            SettingsSectionHeader(title)
                .padding(.leading, 10)
            VStack(alignment: .leading, spacing: 12) {
                rows()
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color.white.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
            if let footer {
                Text(footer)
                    .font(.caption)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .padding(.horizontal, 10)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// The stage menu's row: its label and the chosen stage, drawn as a stand-in (the pop-up is AppKit).
private struct HabitsStandInMenuRow: View {
    let title: String
    let value: String

    var body: some View {
        HStack {
            Text(title)
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
            Spacer()
            HStack(spacing: 6) {
                Text(value)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: 9, weight: .semibold))
            }
            .font(CognifyDesign.Typography.body)
            .foregroundStyle(CognifyDesign.Palette.secondaryText)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(CognifyDesign.Palette.surface2))
            .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(CognifyDesign.Palette.strongHairline, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
        }
    }
}

/// A switch with its two lines (title and what it does), drawn as a stand-in (the switch is AppKit).
private struct HabitsStandInSwitchRow: View {
    let title: String
    let detail: String
    let isOn: Bool

    var body: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(CognifyDesign.Typography.body)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 12)
            Text(isOn ? "On" : "Off")
                .font(CognifyDesign.Typography.body)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(CognifyDesign.Palette.surface2))
                .overlay(RoundedRectangle(cornerRadius: 5, style: .continuous).strokeBorder(CognifyDesign.Palette.strongHairline, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
        }
    }
}

/// The section's rows for one profile, as SettingsView lays them out.
private struct HabitsLanguageRows: View {
    let profile: LearnerLanguageProfile?
    var suggestion: LearnEnglishStageSuggestion?
    var isEnabled = true
    var isSaving = false
    var isBridgeReady = true
    var lastResult: String?
    /// A tutor session running in the chat on screen, in this language.
    var runningSessionLanguage: ExplanationLanguage?

    var body: some View {
        if let suggestion {
            SettingsEnglishStageSuggestionBanner(suggestion: suggestion, isSaving: isSaving, answer: { _ in })
        }
        SettingsExplanationLanguageList(selectedLanguage: profile?.explanationLanguage, isEnabled: isEnabled && !isSaving, select: { _ in })
        SettingsLanguagePreviewNote()
        if let profile, SettingsLanguageWords.hasStages(profile.explanationLanguage) {
            let stage = SettingsLanguageWords.shownStage(of: profile)
            HabitsStandInMenuRow(title: "How much English", value: SettingsLanguageWords.title(of: stage, in: profile.explanationLanguage))
            SettingsEnglishStageSummary(stage: stage, language: profile.explanationLanguage)
            HabitsStandInSwitchRow(
                title: SettingsLanguageWords.moveTowardEnglishTitle,
                detail: SettingsLanguageWords.moveTowardEnglishDetail(isOn: profile.moveTowardEnglish),
                isOn: profile.moveTowardEnglish
            )
        }
        if let profile, let runningSessionLanguage,
           let note = SettingsLanguageWords.runningSessionNote(sessionLanguage: runningSessionLanguage, chosenLanguage: profile.explanationLanguage) {
            SettingsRunningSessionLanguageNote(text: note)
        }
        if let statusText = SettingsLanguageWords.statusText(
            isBridgeReady: isBridgeReady,
            isBuilt: true,
            hasProfile: profile != nil,
            isSaving: isSaving,
            lastResult: lastResult
        ) {
            Text(statusText)
                .font(.callout)
                .foregroundStyle(.secondary)
        }
    }
}

private func habitsLanguageProfile(_ language: ExplanationLanguage, stage: Int, movesTowardEnglish: Bool = true) -> LearnerLanguageProfile {
    LearnerLanguageProfile(explanationLanguage: language, englishStage: stage, moveTowardEnglish: movesTowardEnglish, changedAt: "2026-11-13T03:30:00.000Z")
}

/// The Language section as most students see it: English (the default), then Kannada with the tutor's offer waiting.
private struct HabitsSettingsLanguageSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Settings → Language: the real list, Preview line, stage words and suggestion; the stage menu and the switch are stand-ins")
            HabitsStandInSection(title: "Language", caption: "English, the default (no stages)", footer: SettingsLanguageWords.footer) {
                HabitsLanguageRows(profile: LearningSampleData.languageProfileEnglish)
            }
            HabitsStandInSection(title: "Language", caption: "Kannada at stage 1, after a session that suggests stage 2; then saved", footer: SettingsLanguageWords.footer) {
                HabitsLanguageRows(
                    profile: habitsLanguageProfile(.kannada, stage: 1),
                    suggestion: LearnEnglishStageSuggestion(stage: 2, language: .kannada),
                    lastResult: SettingsLanguageWords.savedText
                )
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .tint(CognifyDesign.Palette.accent)
    }
}

/// The other states: a mix (two stages), Hindi at English with the move
/// turned off, and a mix saved below its floor while a change is saving.
private struct HabitsSettingsLanguageStatesSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Settings → Language, other states")
            HabitsStandInSection(title: "Language", caption: "Kanglish: a mix is mostly English, so it has two steps") {
                HabitsLanguageRows(profile: habitsLanguageProfile(.kannadaEnglish, stage: 2))
            }
            HabitsStandInSection(title: "Language", caption: "Hindi at stage 3 (English), Move toward English off (catch-up)") {
                HabitsLanguageRows(profile: habitsLanguageProfile(.hindi, stage: 3, movesTowardEnglish: false))
            }
            HabitsStandInSection(title: "Language", caption: "Switched to English while a Kannada session runs in the chat on screen") {
                HabitsLanguageRows(profile: LearningSampleData.languageProfileEnglish, lastResult: SettingsLanguageWords.savedText, runningSessionLanguage: .kannada)
            }
            HabitsStandInSection(title: "Language", caption: "Hinglish saved at stage 0: shown at 2, where a mix starts; saving after Yes, Next Time") {
                HabitsLanguageRows(
                    profile: habitsLanguageProfile(.hindiEnglish, stage: 0),
                    suggestion: LearnEnglishStageSuggestion(stage: 3, language: .hindiEnglish),
                    isSaving: true
                )
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .tint(CognifyDesign.Palette.accent)
    }
}

/// When it can't be used: a failed save, and before the bridge is ready.
private struct HabitsSettingsLanguageProblemsSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            SnapshotSectionTitle("Settings → Language, when it can't be used")
            HabitsStandInSection(title: "Language", caption: "Saving failed (the bridge's words)") {
                HabitsLanguageRows(profile: habitsLanguageProfile(.kannada, stage: 0), lastResult: "Cognify's tutor isn't answering. Try again in a moment.")
            }
            HabitsStandInSection(title: "Language", caption: "Before the bridge is ready") {
                HabitsLanguageRows(profile: nil, isEnabled: false, isBridgeReady: false)
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .tint(CognifyDesign.Palette.accent)
    }
}
