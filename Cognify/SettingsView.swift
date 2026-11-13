//
//  SettingsView.swift
//  Cognify
//
//  Settings, as a standard macOS grouped form: the model, the daily
//  reminder (on/off and its time), the exam date, voice (microphone,
//  transcription, ElevenLabs voice and key), screenshots, the shortcuts (the
//  talk key: fn or Right Option, applied live), permissions, and the
//  student's learning data (download it, or erase it). Keys live in the gitignored cognify.local.json and are only
//  ever shown masked; the file is read at launch, so key and voice changes
//  apply after a restart.
//
//  The reminder is HabitsServices' (ReminderScheduler.swift): turning it on
//  is the one place Cognify asks macOS for notifications. The exam date,
//  the download and erasing go through LearningController to the bridge,
//  which owns the learner data.
//
//  Look ("ink and living light", Cognify Phase 1): still the system's
//  grouped form (its controls are the Mac's own), on the window's ink, with
//  overline section titles, Violet as the tint (toggles, the segmented
//  picker, the default button), keycaps for shortcuts, "Granted" in Mint and
//  the fn notice in Amber (the meaning colours). The small pieces are views
//  of plain values at the bottom of the file, so snapshots can draw them.
//

import AppKit
import SwiftUI

struct SettingsView: View {
    @ObservedObject var companionCoordinator: CompanionCoordinator

    @State private var voiceIDText = CognifyLocalConfiguration.shared.elevenLabsVoiceID ?? ""
    @State private var isEditingAPIKey = false
    @State private var newAPIKeyText = ""
    @State private var saveResultMessage: String?
    @State private var hasUnappliedChanges = false
    @State private var examDate = Date()
    @State private var examLabel = ""
    @State private var examResultMessage: String?
    @State private var dataResult: SettingsDataResult?
    @State private var isConfirmingErase = false

    private let launchConfiguration = CognifyLocalConfiguration.shared
    private var learning: LearningController { companionCoordinator.learning }
    private var reminders: ReminderScheduler { HabitsServices.shared.reminders }

    var body: some View {
        Form {
            claudeSection
            remindersSection
            examSection
            voiceSection
            elevenLabsSection
            companionSection
            screenshotSection
            canvasSection
            shortcutsSection
            permissionsSection
            yourDataSection
            Section {
                HStack {
                    Text("Cognify \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")")
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Quit Cognify") { NSApp.terminate(nil) }
                }
            }
        }
        .formStyle(.grouped)
        // The window's ink behind the grouped sections, instead of the system's gray.
        .scrollContentBackground(.hidden)
        .background(CognifyDesign.Palette.windowBackground)
        .tint(CognifyDesign.Palette.accent)
        .frame(width: 520, height: 680)
        .preferredColorScheme(.dark)
        // "Press 🌐 key to" may have changed in System Settings since the last look.
        .onAppear { companionCoordinator.refreshGlobeKeySystemAction() }
        // Notifications may have been turned on or off in System Settings meanwhile.
        .task { await refreshReminderState() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            Task { await refreshReminderState() }
        }
    }

    private func refreshReminderState() async {
        await reminders.refreshAuthorization()
        reminders.refreshNextReminder()
    }

    // MARK: - Reminders

    private var remindersSection: some View {
        Section {
            Toggle("Daily reminder", isOn: Binding(
                get: { reminders.isEnabled },
                set: { isOn in Task { await reminders.setEnabled(isOn) } }
            ))
            DatePicker("Time", selection: Binding(
                get: { reminders.reminderTime() },
                set: { reminders.setReminderTime($0) }
            ), displayedComponents: .hourAndMinute)
            .disabled(!reminders.isEnabled)
            if reminders.isEnabled {
                if reminders.isAskingPermission {
                    Text("Waiting for your answer in the notification prompt…")
                        .foregroundStyle(.secondary)
                } else if reminders.authorization == .denied {
                    SettingsNoticeBanner(
                        meaning: .almost,
                        title: "Notifications are off for Cognify",
                        detail: "Turn on Allow Notifications for Cognify in System Settings, and the reminder starts.",
                        buttonTitle: "Open Notification Settings…",
                        buttonAction: { reminders.openNotificationSettings() }
                    )
                    .padding(.vertical, 2)
                } else {
                    SettingsReminderPreview(nextReminder: reminders.nextReminder, hasPlan: reminders.hasSnapshot, now: Date())
                }
            }
        } header: {
            SettingsSectionHeader("Reminders")
        } footer: {
            Text("Once a day at your time: what's due and about how long it takes. Days with nothing to do stay quiet. Clicking the reminder opens Today.")
        }
    }

    // MARK: - Exam

    /// The exam as the bridge has it (Today's copy is the freshest).
    private var savedExam: ExamCountdown? { learning.today?.exam ?? learning.student?.exam }

    private var examSection: some View {
        Section {
            if learning.hasStudent {
                if let savedExam {
                    SettingsExamCountdownRow(
                        label: savedExam.label,
                        dateText: Self.examDateText(savedExam.date),
                        daysLeft: savedExam.daysLeft
                    )
                }
                DatePicker("Date", selection: $examDate, in: Calendar.current.startOfDay(for: Date())..., displayedComponents: .date)
                TextField("Name", text: $examLabel, prompt: Text("Maths 1 end-sem"))
                HStack {
                    if let examResultMessage {
                        Text(examResultMessage)
                            .font(.callout)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if savedExam != nil {
                        Button("Remove") { saveExam(removing: true) }
                            .disabled(learning.isLoading(.examDate))
                    }
                    Button(savedExam == nil ? "Set Exam Date" : "Save") { saveExam(removing: false) }
                        .disabled(learning.isLoading(.examDate))
                }
            } else {
                Text("Set your exam date once you've picked your route.")
                    .foregroundStyle(.secondary)
            }
        } header: {
            SettingsSectionHeader("Exam")
        } footer: {
            Text("Today counts down the days to it.")
        }
        .onAppear(perform: loadExamFields)
        .onChange(of: savedExam) { _, _ in loadExamFields() }
    }

    private func loadExamFields() {
        guard let savedExam else { return }
        examDate = WidgetSnapshot.date(fromDayString: savedExam.date, calendar: .current) ?? examDate
        examLabel = savedExam.label ?? ""
    }

    private func saveExam(removing: Bool) {
        let trimmedLabel = examLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let errorBefore = learning.lastError?.id
        Task {
            await learning.setExamDate(removing ? nil : examDate, label: removing || trimmedLabel.isEmpty ? nil : trimmedLabel)
            if !learning.isBuilt(.examDate) {
                examResultMessage = "Saving the exam date isn't built yet."
            } else if let error = learning.lastError, error.id != errorBefore, error.activity == .examDate {
                examResultMessage = error.message
            } else {
                examResultMessage = removing ? "Removed." : "Saved."
                if removing { examLabel = "" }
            }
        }
    }

    /// "Tue 8 Dec 2026" from YYYY-MM-DD.
    private static func examDateText(_ dayString: String) -> String {
        guard let date = WidgetSnapshot.date(fromDayString: dayString, calendar: .current) else { return dayString }
        return date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).year())
    }

    // MARK: - Your data

    private var yourDataSection: some View {
        Section {
            LabeledContent {
                Button("Download My Data…", action: downloadData)
                    .disabled(!learning.hasStudent || learning.isLoading(.dataExport))
            } label: {
                Text("Download my data")
                Text("JSON and CSV files: your route, placement, answers, reviews and progress.")
            }
            LabeledContent {
                Button("Erase…", role: .destructive) { isConfirmingErase = true }
                    .disabled(!learning.hasStudent || learning.isLoading(.dataErasure))
            } label: {
                Text("Erase my learning data")
                Text("Deletes it from this Mac. Your chats and subjects stay.")
            }
            if !learning.hasStudent, dataResult == nil {
                Text("Nothing to download or erase yet: your learning data starts when you pick your route.")
                    .foregroundStyle(.secondary)
            }
            if let dataResult {
                SettingsDataResultRow(result: dataResult) { folderURL in
                    NSWorkspace.shared.activateFileViewerSelecting([folderURL])
                }
            }
        } header: {
            SettingsSectionHeader("Your data")
        } footer: {
            Text("Your learning data stays on this Mac. The download is for your course report or your own records.")
        }
        .confirmationDialog("Erase your learning data?", isPresented: $isConfirmingErase) {
            Button("Erase My Learning Data", role: .destructive, action: eraseData)
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This deletes your route, placement results, answers, reviews, streak and exam date from this Mac. Your chats and subjects stay. It can't be undone, so download your data first if you want a copy.")
        }
    }

    /// A new folder, named in a save panel, gets the JSON and CSV files.
    private func downloadData() {
        let savePanel = NSSavePanel()
        savePanel.title = "Download My Data"
        savePanel.message = "Cognify saves your learning data as JSON and CSV files in a new folder."
        savePanel.prompt = "Download"
        savePanel.nameFieldLabel = "Folder name:"
        savePanel.nameFieldStringValue = "Cognify learning data \(LearningController.calendarDayString(for: Date()))"
        savePanel.canCreateDirectories = true
        savePanel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        guard savePanel.runModal() == .OK, let folderURL = savePanel.url else { return }
        let errorBefore = learning.lastError?.id
        Task {
            do {
                try FileManager.default.createDirectory(at: folderURL, withIntermediateDirectories: true)
            } catch {
                dataResult = .problem("Couldn't make the folder: \(error.localizedDescription)")
                return
            }
            if let reply = await learning.exportData(toFolder: folderURL) {
                dataResult = .downloaded(folderURL: URL(fileURLWithPath: reply.folderPath), fileCount: reply.files.count)
            } else {
                dataResult = .problem(problemMessage(during: .dataExport, errorBefore: errorBefore, notBuiltText: "Downloading your data isn't built yet."))
            }
        }
    }

    private func eraseData() {
        let errorBefore = learning.lastError?.id
        Task {
            if await learning.eraseData() {
                dataResult = .erased
            } else {
                dataResult = .problem(problemMessage(during: .dataErasure, errorBefore: errorBefore, notBuiltText: "Erasing your data isn't built yet."))
            }
        }
    }

    private func problemMessage(during activity: LearningActivity, errorBefore: UUID?, notBuiltText: String) -> String {
        if !learning.isBuilt(activity) { return notBuiltText }
        if let error = learning.lastError, error.id != errorBefore, error.activity == activity { return error.message }
        return "Something went wrong. Try again in a moment."
    }

    // MARK: - Claude

    private var claudeSection: some View {
        Section {
            Picker("Model", selection: Binding(
                get: { companionCoordinator.selectedModelAlias },
                set: { companionCoordinator.selectModel($0) }
            )) {
                ForEach(FullAppView.modelChoices, id: \.alias) { modelChoice in
                    Text(modelChoice.name).tag(modelChoice.alias)
                }
            }
            LabeledContent("Account") {
                Text("Your Claude Code login (no API key)")
                    .foregroundStyle(.secondary)
            }
        } header: {
            SettingsSectionHeader("Claude")
        } footer: {
            Text("Used for every reply. Sonnet is the best mix of speed and quality.")
        }
    }

    // MARK: - Voice

    private var voiceSection: some View {
        Section {
            Picker("Microphone", selection: Binding(
                get: { companionCoordinator.selectedMicrophoneIdentifier },
                set: { companionCoordinator.selectMicrophone($0) }
            )) {
                Text(automaticMicrophoneLabel)
                    .tag(AudioInputDeviceCatalog.automaticSelectionIdentifier)
                ForEach(companionCoordinator.availableMicrophones) { microphone in
                    Text(microphone.isBluetooth ? "\(microphone.displayName) (Bluetooth)" : microphone.displayName)
                        .tag(microphone.uniqueIdentifier)
                }
                if isSelectedMicrophoneDisconnected {
                    Text("Saved microphone (not connected)")
                        .tag(companionCoordinator.selectedMicrophoneIdentifier)
                }
            }
            Picker("Transcription", selection: Binding(
                get: { companionCoordinator.voiceTranscriptionMode },
                set: { companionCoordinator.selectVoiceTranscriptionMode($0) }
            )) {
                Text("Fast").tag(VoiceTranscriptionMode.fast)
                Text("Accurate").tag(VoiceTranscriptionMode.accurate)
            }
            .pickerStyle(.segmented)
            .help("Fast: words stream while you talk. Accurate: the whole sentence is transcribed after you let go (a little slower).")
        } header: {
            SettingsSectionHeader("Voice")
        }
    }

    private var automaticMicrophoneLabel: String {
        if companionCoordinator.selectedMicrophoneIdentifier == AudioInputDeviceCatalog.automaticSelectionIdentifier,
           let resolvedMicrophone = companionCoordinator.resolvedMicrophone {
            return "Automatic (\(resolvedMicrophone.displayName))"
        }
        return "Automatic"
    }

    private var isSelectedMicrophoneDisconnected: Bool {
        companionCoordinator.selectedMicrophoneIdentifier != AudioInputDeviceCatalog.automaticSelectionIdentifier
            && !companionCoordinator.availableMicrophones.contains {
                $0.uniqueIdentifier == companionCoordinator.selectedMicrophoneIdentifier
            }
    }

    // MARK: - ElevenLabs

    private var elevenLabsSection: some View {
        Section {
            TextField("Voice ID", text: $voiceIDText)
                .font(CognifyDesign.Typography.code)
            LabeledContent("API key") {
                if isEditingAPIKey {
                    SecureField("Paste the new key", text: $newAPIKeyText)
                        .frame(maxWidth: 240)
                } else {
                    HStack(spacing: 10) {
                        Text(CognifyLocalConfiguration.masked(launchConfiguration.elevenLabsAPIKey))
                            .font(CognifyDesign.Typography.code)
                            .foregroundStyle(.secondary)
                        Button("Change…") { isEditingAPIKey = true }
                    }
                }
            }
            HStack {
                if let saveResultMessage {
                    Text(saveResultMessage)
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if hasUnappliedChanges {
                    Button("Restart Cognify", action: restartCognify)
                }
                Button("Save", action: saveElevenLabsSettings)
                    .disabled(!hasEditsToSave)
                    .keyboardShortcut(.defaultAction)
            }
        } header: {
            SettingsSectionHeader("ElevenLabs")
        } footer: {
            Text("Stored in cognify.local.json, which is never committed. Changes apply after a restart.")
        }
    }

    private var hasEditsToSave: Bool {
        let trimmedVoiceID = voiceIDText.trimmingCharacters(in: .whitespacesAndNewlines)
        let voiceIDChanged = trimmedVoiceID != (launchConfiguration.elevenLabsVoiceID ?? "") && !trimmedVoiceID.isEmpty
        let keyEntered = isEditingAPIKey && !newAPIKeyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return voiceIDChanged || keyEntered
    }

    private func saveElevenLabsSettings() {
        let trimmedVoiceID = voiceIDText.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedKey = newAPIKeyText.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try CognifyLocalConfiguration.saveElevenLabsSettings(
                apiKey: trimmedKey.isEmpty ? nil : trimmedKey,
                voiceID: trimmedVoiceID.isEmpty ? nil : trimmedVoiceID
            )
            saveResultMessage = "Saved. Restart Cognify to use it."
            hasUnappliedChanges = true
            isEditingAPIKey = false
            newAPIKeyText = ""
        } catch {
            saveResultMessage = "Couldn't save: \(error.localizedDescription)"
        }
    }

    /// Opens a fresh copy of the app, then quits this one.
    private func restartCognify() {
        let openConfiguration = NSWorkspace.OpenConfiguration()
        openConfiguration.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: openConfiguration) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    // MARK: - Companion

    private var companionSection: some View {
        Section {
            LabeledContent("Pointer color") {
                CompanionPointerColorPicker(selection: Binding(
                    get: { companionCoordinator.companionPointerColor },
                    set: { companionCoordinator.setCompanionPointerColor($0) }
                ))
            }
            Toggle("Keep the companion next to your cursor", isOn: Binding(
                get: { companionCoordinator.companionAlwaysVisible },
                set: { companionCoordinator.setCompanionAlwaysVisible($0) }
            ))
            Toggle("Screen-edge glow", isOn: Binding(
                get: { companionCoordinator.screenEdgeGlowEnabled },
                set: { companionCoordinator.setScreenEdgeGlowEnabled($0) }
            ))
            .help("Light round the screen's edges while Cognify listens, thinks, speaks or draws on your screen, and a quick mint flash when it takes a screenshot.")
        } header: {
            SettingsSectionHeader("Companion")
        } footer: {
            // Each toggle by name: the footer sits under the last row (the glow),
            // so a bare "Off: … On: …" read as if it described the glow.
            VStack(alignment: .leading, spacing: 6) {
                Text("Keep the companion next to your cursor: off, the pointer appears only while you talk to Cognify and while it points at something; on, it stays next to your cursor, and hides while you type, like the cursor does.")
                Text("Screen-edge glow: the edges of the screen light up while Cognify listens, thinks, speaks or draws on your screen, with a quick mint flash when it takes a screenshot.")
            }
        }
    }

    // MARK: - Screenshots

    private var screenshotSection: some View {
        Section {
            Toggle("Name screenshots automatically", isOn: Binding(
                get: { companionCoordinator.screenshotNamingEnabled },
                set: { companionCoordinator.setScreenshotNamingEnabled($0) }
            ))
        } header: {
            SettingsSectionHeader("Screenshots")
        } footer: {
            Text("Haiku gives each screenshot a short description for its file name, like “004 DaVinci Resolve color page.jpg”.")
        }
    }

    // MARK: - Canvas

    private var canvasSection: some View {
        Section {
            LabeledContent("Obsidian vault") {
                HStack(spacing: 8) {
                    Text(companionCoordinator.obsidianVaultPath.map { ($0 as NSString).abbreviatingWithTildeInPath } ?? "Not chosen")
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Button("Choose…") { chooseObsidianVault() }
                }
            }
        } header: {
            SettingsSectionHeader("Canvas")
        } footer: {
            Text("A canvas's “Send to Obsidian” saves it into this vault as an Excalidraw drawing, in the Excalidraw plugin's folder. Every canvas is also kept in the chat's folder as a .excalidraw file.")
        }
    }

    private func chooseObsidianVault() {
        let openPanel = NSOpenPanel()
        openPanel.canChooseDirectories = true
        openPanel.canChooseFiles = false
        openPanel.allowsMultipleSelection = false
        openPanel.prompt = "Choose Vault"
        openPanel.message = "Choose your Obsidian vault (the folder that holds .obsidian)."
        if let currentVaultPath = companionCoordinator.obsidianVaultPath {
            openPanel.directoryURL = URL(fileURLWithPath: currentVaultPath)
        }
        if openPanel.runModal() == .OK, let chosenURL = openPanel.url {
            companionCoordinator.setObsidianVaultPath(chosenURL.path)
        }
    }

    // MARK: - Shortcuts

    private var shortcutsSection: some View {
        let talkKeycap = companionCoordinator.pushToTalkKey.keycapLabel
        return Section {
            Picker("Talk key", selection: Binding(
                get: { companionCoordinator.pushToTalkKey },
                set: { companionCoordinator.selectPushToTalkKey($0) }
            )) {
                ForEach(PushToTalkKey.allCases) { pushToTalkKey in
                    Text(pushToTalkKey.settingsChoiceLabel).tag(pushToTalkKey)
                }
            }
            if companionCoordinator.showsGlobeKeyNotice {
                globeKeyNotice
            }
            LabeledContent("Talk") { shortcutLabel("Hold \(talkKeycap)") }
            LabeledContent("Hear a spoken guide's next steps") { shortcutLabel("Tap \(talkKeycap)") }
            LabeledContent("Attach a screenshot to your next message") { shortcutLabel("\(talkKeycap) S") }
            LabeledContent("Stop a reply while it speaks") { shortcutLabel(talkKeycap) }
            LabeledContent("Close the island") { shortcutLabel("esc") }
        } header: {
            SettingsSectionHeader("Shortcuts")
        } footer: {
            Text("fn leaves Control + Option to Curzor, so the two apps can run side by side. Right Option is for a keyboard whose fn key the Mac doesn't see.")
        }
    }

    /// macOS also acts on fn while "Press 🌐 key to" isn't Do Nothing: a tap
    /// for the next steps would also open Emoji & Symbols (or switch the input
    /// source, or start dictation). Read from System Settings, never changed
    /// by Cognify; shown until the user sets it to Do Nothing.
    private var globeKeyNotice: some View {
        let globeKeySystemAction = companionCoordinator.globeKeySystemAction
        return SettingsNoticeBanner(
            meaning: .almost,
            title: "macOS also uses the fn key",
            detail: "“Press 🌐 key to” is set to \(globeKeySystemAction.systemSettingsName) in Keyboard settings, so pressing fn also \(globeKeySystemAction.effectOfPressingFn). Set it to Do Nothing so fn only talks to Cognify.",
            buttonTitle: "Open Keyboard Settings…",
            buttonAction: { companionCoordinator.openKeyboardSettingsForGlobeKey() }
        )
        .padding(.vertical, 2)
    }

    private func shortcutLabel(_ keys: String) -> some View {
        SettingsKeycap(keys)
    }

    // MARK: - Permissions

    private var permissionsSection: some View {
        Section {
            permissionRow(
                title: "Microphone",
                detail: "To hear you while you hold \(companionCoordinator.pushToTalkKey.nameInText)",
                isGranted: companionCoordinator.hasMicrophonePermission,
                grantAction: companionCoordinator.requestMicrophonePermission
            )
            permissionRow(
                title: "Accessibility",
                detail: "To notice \(companionCoordinator.pushToTalkKey.nameInText) from any app",
                isGranted: companionCoordinator.hasAccessibilityPermission,
                grantAction: companionCoordinator.requestAccessibilityPermission
            )
            permissionRow(
                title: "Screen Recording",
                detail: "For screenshots (reopen Cognify after granting)",
                isGranted: companionCoordinator.hasScreenRecordingPermission,
                grantAction: companionCoordinator.requestScreenRecordingPermission
            )
        } header: {
            SettingsSectionHeader("Permissions")
        }
    }

    private func permissionRow(title: String, detail: String, isGranted: Bool, grantAction: @escaping () -> Void) -> some View {
        SettingsPermissionRow(title: title, detail: detail, isGranted: isGranted, grantAction: grantAction)
    }
}

// MARK: - Pieces (plain values, so snapshots can draw them)

/// A section's title: an overline (uppercase 11 semibold, +0.06 em, tertiary).
struct SettingsSectionHeader: View {
    let title: String

    init(_ title: String) {
        self.title = title
    }

    var body: some View {
        OverlineLabel(title)
    }
}

/// A shortcut's keys as a keycap: SF Pro Rounded on a card-coloured cap
/// with a hairline edge.
struct SettingsKeycap: View {
    let keys: String

    init(_ keys: String) {
        self.keys = keys
    }

    var body: some View {
        let capShape = RoundedRectangle(cornerRadius: 5, style: .continuous)
        Text(keys)
            .font(.system(size: 12, weight: .medium, design: .rounded))
            .foregroundStyle(CognifyDesign.Palette.primaryText)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(capShape.fill(CognifyDesign.Palette.surface2))
            .overlay(capShape.strokeBorder(CognifyDesign.Palette.strongHairline, lineWidth: 1))
    }
}

/// One permission: what it's for, then "Granted" in Mint, or a Grant button.
struct SettingsPermissionRow: View {
    let title: String
    let detail: String
    let isGranted: Bool
    let grantAction: () -> Void

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
            }
            Spacer()
            if isGranted {
                MeaningLabel(.correct, "Granted")
            } else {
                Button("Grant", action: grantAction)
            }
        }
    }
}

/// What the next reminder will say and when, under the reminder's switch.
struct SettingsReminderPreview: View {
    let nextReminder: ScheduledReminder?
    /// Whether Today's summary has arrived (without it, nothing can be planned yet).
    let hasPlan: Bool
    let now: Date
    var calendar: Calendar = .current

    var body: some View {
        if let nextReminder {
            VStack(alignment: .leading, spacing: 6) {
                Text("Next: \(Self.whenText(nextReminder.fireDate, now: now, calendar: calendar))")
                    .font(.caption)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "bell.badge.fill")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(CognifyDesign.Palette.accent)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(nextReminder.digest.title)
                            .font(CognifyDesign.Typography.body.weight(.semibold))
                            .foregroundStyle(CognifyDesign.Palette.primaryText)
                        Text(nextReminder.digest.body)
                            .font(.callout)
                            .foregroundStyle(CognifyDesign.Palette.secondaryText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(CognifyDesign.Palette.surface2))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(CognifyDesign.Palette.hairline, lineWidth: 1))
            }
            .accessibilityElement(children: .combine)
        } else {
            Text(hasPlan
                ? "No reminder this week: nothing's due on the days ahead."
                : "Your first reminder is set once Cognify has your plan.")
                .font(.callout)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
        }
    }

    /// "Today at 6:00 PM", "Tomorrow at 6:00 PM", "Friday at 6:00 PM".
    static func whenText(_ fireDate: Date, now: Date, calendar: Calendar) -> String {
        let timeText = fireDate.formatted(date: .omitted, time: .shortened)
        if calendar.isDate(fireDate, inSameDayAs: now) { return "Today at \(timeText)" }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(fireDate, inSameDayAs: tomorrow) {
            return "Tomorrow at \(timeText)"
        }
        return "\(fireDate.formatted(.dateTime.weekday(.wide))) at \(timeText)"
    }
}

/// The exam's countdown: its name, the day, and the days left as a rounded number.
struct SettingsExamCountdownRow: View {
    let label: String?
    let dateText: String
    let daysLeft: Int

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label ?? "Your exam")
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                Text(dateText)
                    .font(.caption)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
            }
            Spacer()
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text("\(daysLeft)")
                    .font(CognifyDesign.Typography.inlineMetric)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
                Text(daysLeft == 1 ? "day to go" : "days to go")
                    .font(.caption)
                    .foregroundStyle(CognifyDesign.Palette.secondaryText)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// What the last download or erase did.
enum SettingsDataResult: Equatable {
    case downloaded(folderURL: URL, fileCount: Int)
    case erased
    case problem(String)
}

/// The last download's or erase's outcome, in its meaning's colour (a download offers Show in Finder).
struct SettingsDataResultRow: View {
    let result: SettingsDataResult
    let showInFinder: (URL) -> Void

    var body: some View {
        switch result {
        case .downloaded(let folderURL, let fileCount):
            HStack {
                MeaningLabel(.correct, "Saved \(fileCount == 1 ? "1 file" : "\(fileCount) files") to “\(folderURL.lastPathComponent)”")
                Spacer()
                Button("Show in Finder") { showInFinder(folderURL) }
            }
        case .erased:
            MeaningLabel(.correct, "Your learning data was erased")
        case .problem(let message):
            Label {
                Text(message)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
            } icon: {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(CognifyDesign.Palette.almost)
            }
            .font(.callout)
        }
    }
}

/// A notice in a meaning's colour: its symbol and title, a line of detail and one button.
struct SettingsNoticeBanner: View {
    let meaning: CognifyMeaning
    let title: String
    let detail: String
    let buttonTitle: String
    let buttonAction: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label {
                Text(title)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
            } icon: {
                Image(systemName: meaning == .almost ? "exclamationmark.triangle.fill" : meaning.symbolName)
                    .foregroundStyle(meaning.color)
            }
            .font(CognifyDesign.Typography.body.weight(.semibold))
            Text(detail)
                .font(.callout)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
            Button(buttonTitle, action: buttonAction)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .meaningBackground(meaning, in: RoundedRectangle(cornerRadius: 10, style: .continuous), opacity: 0.1)
    }
}
