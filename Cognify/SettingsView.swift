//
//  SettingsView.swift
//  Cognify
//
//  Settings, as a standard macOS grouped form: the model, the daily
//  reminder (on/off and its time), the exam date, the explanation language
//  (and how much English), voice (microphone,
//  transcription, ElevenLabs voice and key), screenshots, the shortcuts (the
//  talk key: fn or Right Option, applied live), permissions, and the
//  student's learning data (download it, erase it, or erase it and play the welcome tour again). Keys live in the gitignored cognify.local.json and are only
//  ever shown masked; the file is read at launch, so key and voice changes
//  apply after a restart.
//
//  The reminder is HabitsServices' (ReminderScheduler.swift): turning it on
//  is the one place Cognify asks macOS for notifications. The exam date,
//  the language, the download and erasing go through LearningController to
//  the bridge, which owns the learner data.
//
//  Language (Phase 7, plan §8 item 9): English, Kannada, Kanglish, Hindi or
//  Hinglish, with the maths terms always in English. The Indian languages
//  are marked Preview until a native speaker has checked their maths words.
//  For Kannada and Hindi, how much English the tutor uses (the English stage,
//  explanation-pipeline.md §5) is shown in plain words and can be changed;
//  a stage the tutor suggests after a session waits here (and on Learn) for
//  a yes or a not now (the bridge keeps a not now), never applied silently;
//  "Move toward English" turns those suggestions on or off. The voice follows
//  the choice (CompanionCoordinator, "The student's language"), except in a
//  tutor session already under way in another language: it keeps its own
//  until it ends, and a line under the list says so. The words are Learn's
//  (`LearnLanguageWords`, `LearnEnglishStageSuggestion`), so both screens
//  say the same.
//
//  Reminders: the next reminder is shown only once macOS allows
//  notifications (a reminder that can't be set is never promised); turned
//  on while they're off, it's set the moment they're allowed.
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
    /// Opens the welcome tour from its first step, after Start Over has erased the learning data.
    let onStartOver: () -> Void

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
    @State private var isConfirmingStartOver = false
    @State private var languageResultMessage: String?

    private let launchConfiguration = CognifyLocalConfiguration.shared
    private var learning: LearningController { companionCoordinator.learning }
    private var reminders: ReminderScheduler { HabitsServices.shared.reminders }

    var body: some View {
        Form {
            claudeSection
            remindersSection
            examSection
            languageSection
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
                } else if reminders.authorization == .notAsked {
                    // On, but macOS was never asked (the prompt didn't show): nothing can be set yet.
                    SettingsNoticeBanner(
                        meaning: .almost,
                        title: "Cognify can't post notifications yet",
                        detail: "macOS asks once whether Cognify may. Say yes, and the reminder starts.",
                        buttonTitle: "Allow Notifications…",
                        buttonAction: { Task { await reminders.setEnabled(true) } }
                    )
                    .padding(.vertical, 2)
                } else if reminders.authorization.letsRemindersBeSet {
                    // Only a reminder that's really set is promised.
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

    // MARK: - Language

    /// The language can be chosen once the bridge has said what it is (before enrolment too: the bridge keeps it for the student who enrols next).
    private var canChooseLanguage: Bool {
        learning.isBridgeReady && learning.languageProfile != nil && learning.isBuilt(.language) && !learning.isLoading(.language)
    }

    private var languageSection: some View {
        let profile = learning.languageProfile
        return Section {
            if let suggestion = LearnEnglishStageSuggestion(learning: learning) {
                SettingsEnglishStageSuggestionBanner(
                    suggestion: suggestion,
                    isSaving: learning.isLoading(.language),
                    answer: answerEnglishStageSuggestion
                )
                .padding(.vertical, 2)
            }
            SettingsExplanationLanguageList(
                selectedLanguage: profile?.explanationLanguage,
                isEnabled: canChooseLanguage,
                select: { language in chooseLanguage(language) }
            )
            SettingsLanguagePreviewNote()
            if let profile, SettingsLanguageWords.hasStages(profile.explanationLanguage) {
                Picker("How much English", selection: Binding(
                    get: { SettingsLanguageWords.shownStage(of: profile) },
                    set: { stage in chooseLanguage(profile.explanationLanguage, englishStage: stage) }
                )) {
                    ForEach(SettingsLanguageWords.offeredStages(for: profile.explanationLanguage), id: \.self) { stage in
                        Text(SettingsLanguageWords.title(of: stage, in: profile.explanationLanguage)).tag(stage)
                    }
                }
                .disabled(!canChooseLanguage)
                SettingsEnglishStageSummary(
                    stage: SettingsLanguageWords.shownStage(of: profile),
                    language: profile.explanationLanguage
                )
                Toggle(isOn: Binding(
                    get: { profile.moveTowardEnglish },
                    set: { isOn in setMoveTowardEnglish(isOn) }
                )) {
                    Text(SettingsLanguageWords.moveTowardEnglishTitle)
                    Text(SettingsLanguageWords.moveTowardEnglishDetail(isOn: profile.moveTowardEnglish))
                }
                .disabled(!canChooseLanguage)
            }
            if let profile,
               let sessionLanguage = companionCoordinator.runningTutorSessionLanguageInActiveChat,
               let runningSessionNote = SettingsLanguageWords.runningSessionNote(sessionLanguage: sessionLanguage, chosenLanguage: profile.explanationLanguage) {
                SettingsRunningSessionLanguageNote(text: runningSessionNote)
            }
            if let languageStatusText {
                Text(languageStatusText)
                    .font(.callout)
                    .foregroundStyle(.secondary)
            }
        } header: {
            SettingsSectionHeader("Language")
        } footer: {
            Text(SettingsLanguageWords.footer)
        }
    }

    private var languageStatusText: String? {
        SettingsLanguageWords.statusText(
            isBridgeReady: learning.isBridgeReady,
            isBuilt: learning.isBuilt(.language),
            hasProfile: learning.languageProfile != nil,
            isSaving: learning.isLoading(.language),
            lastResult: languageResultMessage
        )
    }

    /// Saves a language (and, from the stage menu, a stage). The voice and
    /// the transcription follow it from the next time you talk.
    private func chooseLanguage(_ language: ExplanationLanguage, englishStage: Int? = nil) {
        guard canChooseLanguage else { return }
        if let profileBefore = learning.languageProfile, profileBefore.explanationLanguage == language {
            // The same language again: only a different stage is a change.
            guard let englishStage, englishStage != SettingsLanguageWords.shownStage(of: profileBefore) else { return }
        }
        saveLanguage { await learning.setExplanationLanguage(language, englishStage: englishStage) }
    }

    private func answerEnglishStageSuggestion(accepts: Bool) {
        guard accepts else {
            // Not now is kept by the bridge, so the next session doesn't offer it straight away again.
            saveLanguage(saysSaved: false) { await learning.dismissEnglishStageSuggestion() }
            return
        }
        saveLanguage { await learning.acceptEnglishStageSuggestion() }
    }

    /// "Move toward English": whether the tutor may suggest a little more English after a session.
    private func setMoveTowardEnglish(_ isOn: Bool) {
        guard canChooseLanguage, learning.languageProfile?.moveTowardEnglish != isOn else { return }
        saveLanguage { await learning.setMoveTowardEnglish(isOn) }
    }

    /// - Parameter saysSaved: "Saved." when it worked (not for a not now: nothing changed that the student sees).
    private func saveLanguage(saysSaved: Bool = true, _ save: @escaping () async -> Void) {
        let errorBefore = learning.lastError?.id
        languageResultMessage = nil
        Task {
            await save()
            if !learning.isBuilt(.language) {
                languageResultMessage = nil
            } else if let error = learning.lastError, error.id != errorBefore, error.activity == .language {
                languageResultMessage = error.message
            } else {
                languageResultMessage = saysSaved ? SettingsLanguageWords.savedText : nil
            }
        }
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
            LabeledContent {
                Button("Start Over…", role: .destructive) { isConfirmingStartOver = true }
                    .disabled(learning.isLoading(.dataErasure))
                    // On the button: the section already carries Erase's dialog.
                    .confirmationDialog("Start over as a new student?", isPresented: $isConfirmingStartOver) {
                        Button("Erase and Start Over", role: .destructive, action: startOver)
                        Button("Cancel", role: .cancel) {}
                    } message: {
                        Text("This deletes your route, placement results, answers, reviews, streak, exam date and explanation language from this Mac, then opens the welcome tour from the beginning. Your chats and subjects stay. It can't be undone, so download your data first if you want a copy.")
                    }
            } label: {
                Text(SettingsStartOverWords.title)
                Text(SettingsStartOverWords.detail)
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

    /// Erases, then the tour. If erasing failed, the tour doesn't open: it would show the old student's route.
    private func startOver() {
        let errorBefore = learning.lastError?.id
        Task {
            if await learning.eraseDataToStartOver() {
                dataResult = nil
                onStartOver()
            } else {
                dataResult = .problem(problemMessage(during: .dataErasure, errorBefore: errorBefore, notBuiltText: "Starting over isn't built yet."))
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
                Text(CognifyLocalConfiguration.claudeSignInDescription())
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
            Toggle("Text-voice", isOn: Binding(
                get: { companionCoordinator.textVoiceModeEnabled },
                set: { companionCoordinator.setTextVoiceModeEnabled($0) }
            ))
            .help("Typed messages are answered as if you'd said them: short, conversational and spoken aloud.")
        } header: {
            SettingsSectionHeader("Companion")
        } footer: {
            // Each toggle by name: the footer sits under the last row (the glow),
            // so a bare "Off: … On: …" read as if it described the glow.
            VStack(alignment: .leading, spacing: 6) {
                Text("Keep the companion next to your cursor: off, the pointer appears only while you talk to Cognify and while it points at something; on, it stays next to your cursor, and hides while you type, like the cursor does.")
                Text("Screen-edge glow: the edges of the screen light up while Cognify listens, thinks, speaks or draws on your screen, with a quick mint flash when it takes a screenshot.")
                Text("Text-voice: what you type is answered as if you'd said it, short and spoken aloud. Also the waveform button beside the text field.")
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

/// The Start Over row's words (Settings and its snapshot).
enum SettingsStartOverWords {
    static let title = "Start over as a new student"
    static let detail = "Erases your learning data and plays the welcome tour again. Your chats and subjects stay."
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

// MARK: - Language pieces

/// Settings → Language's words: the footer, the status line, and the
/// English stage (explanation-pipeline.md §5) in the student's words, how
/// much English the tutor uses for Kannada and Hindi and their mixes.
enum SettingsLanguageWords {
    static let footer = "Whichever you pick, maths terms and the maths itself stay in English; in Kannada or Hindi, each term is explained the first time it comes up. Cognify listens to you and talks back in the language you pick."

    static let savedText = "Saved."

    /// Why the list can't be used yet, or what the last change did (nil: nothing to say).
    static func statusText(isBridgeReady: Bool, isBuilt: Bool, hasProfile: Bool, isSaving: Bool, lastResult: String?) -> String? {
        if !isBridgeReady { return "Cognify is still starting. Your language shows here in a moment." }
        if !isBuilt { return "Choosing a language isn't built yet." }
        if !hasProfile { return "Your language shows here once Cognify has loaded your learning data." }
        if isSaving { return "Saving…" }
        return lastResult
    }

    /// English has no stages: it's English already.
    static func hasStages(_ language: ExplanationLanguage) -> Bool {
        LearnLanguageWords.indianLanguageName(language) != nil
    }

    /// A mix is mostly English by definition, so it starts at stage 2
    /// (`effectiveEnglishStage` in languageTypes.ts); Kannada and Hindi have all four.
    static func offeredStages(for language: ExplanationLanguage) -> [Int] {
        switch language {
        case .kannadaEnglish, .hindiEnglish: [2, 3]
        default: Array(LearnerLanguageProfile.englishStages)
        }
    }

    /// The stage the tutor actually explains at: a mix saved at 0 or 1 is explained at 2.
    static func shownStage(of profile: LearnerLanguageProfile) -> Int {
        let offeredStages = offeredStages(for: profile.explanationLanguage)
        return min(max(profile.englishStage, offeredStages.first ?? 0), offeredStages.last ?? 3)
    }

    /// The stage's name in the menu.
    static func title(of stage: Int, in language: ExplanationLanguage) -> String {
        let languageName = LearnLanguageWords.indianLanguageName(language) ?? "Your language"
        switch stage {
        case 0: return "\(languageName), every term explained"
        case 1: return "\(languageName), new terms explained"
        case 2: return "Mostly English"
        default: return "English, \(languageName) when you ask"
        }
    }

    /// What the tutor does at this stage (the same words as Learn's suggestion card).
    static func detail(of stage: Int, in language: ExplanationLanguage) -> String {
        let languageName = LearnLanguageWords.indianLanguageName(language) ?? "your language"
        switch stage {
        case 0: return "The tutor explains in \(languageName). Maths terms stay in English, and each one is explained in \(languageName) the first time it comes up in a session."
        case 1: return "The tutor explains in \(languageName), and explains only the maths terms that are new to you."
        case 2: return "The tutor explains mostly in English, and goes back to \(languageName) when something's hard or you ask."
        default: return "The tutor explains in English, and uses \(languageName) only when you ask."
        }
    }

    static let moveTowardEnglishTitle = "Move toward English"

    /// Under the switch: what it does, on and off.
    static func moveTowardEnglishDetail(isOn: Bool) -> String {
        isOn
            ? "When you're ready, the tutor suggests a little more English. Nothing changes until you say yes."
            : "The tutor won't suggest more English. You can still change how much English above."
    }

    /// While the chat on screen holds a tutor session in another language
    /// than the one chosen here: that session carries on in its own (the
    /// tutor plans a whole session in one language). Nil when they're the same.
    static func runningSessionNote(sessionLanguage: ExplanationLanguage, chosenLanguage: ExplanationLanguage) -> String? {
        guard sessionLanguage != chosenLanguage, sessionLanguage != .unrecognized, chosenLanguage != .unrecognized else { return nil }
        return "The session you're in carries on in \(LearnLanguageWords.title(sessionLanguage)), voice included, until it ends. Sessions after it are in \(LearnLanguageWords.title(chosenLanguage))."
    }
}

/// The five explanation languages as a list of choices, one selected
/// (Learn's order: English, then each Indian language before its mix).
struct SettingsExplanationLanguageList: View {
    /// Nil until the bridge has said, or for a language this app doesn't know.
    let selectedLanguage: ExplanationLanguage?
    let isEnabled: Bool
    let select: (ExplanationLanguage) -> Void

    @Environment(\.accessibilityReduceMotion) private var reducesMotion

    var body: some View {
        VStack(spacing: 6) {
            ForEach(LearnLanguageWords.choices, id: \.self) { language in
                SettingsExplanationLanguageRow(
                    language: language,
                    isSelected: language == selectedLanguage,
                    select: { select(language) }
                )
            }
        }
        // The system dims disabled buttons itself.
        .disabled(!isEnabled)
        .animation(reducesMotion ? nil : .easeOut(duration: 0.15), value: selectedLanguage)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Explanation language")
    }
}

/// One language: a radio mark, its name (in its own script too), what it
/// means, and Preview for the Indian languages.
struct SettingsExplanationLanguageRow: View {
    let language: ExplanationLanguage
    let isSelected: Bool
    let select: () -> Void

    private typealias Palette = CognifyDesign.Palette

    /// The name in its own script, beside the English name.
    static func ownScriptName(_ language: ExplanationLanguage) -> String? {
        switch language {
        case .kannada: "ಕನ್ನಡ"
        case .hindi: "हिन्दी"
        default: nil
        }
    }

    var body: some View {
        let rowShape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        Button(action: select) {
            HStack(spacing: 12) {
                radioMark
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(LearnLanguageWords.title(language))
                            .font(CognifyDesign.Typography.body.weight(.semibold))
                            .foregroundStyle(Palette.primaryText)
                        if let ownScriptName = Self.ownScriptName(language) {
                            Text(ownScriptName)
                                .font(CognifyDesign.Typography.body)
                                .foregroundStyle(Palette.secondaryText)
                        }
                    }
                    Text(LearnLanguageWords.help(language))
                        .font(.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                if LearnLanguageWords.isPreview(language) {
                    SettingsPreviewBadge()
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(rowShape.fill(isSelected ? Palette.selectedFill : Color.clear))
            .overlay(rowShape.strokeBorder(isSelected ? Palette.selectedRim : Palette.hairline, lineWidth: 1))
            .contentShape(rowShape)
        }
        .buttonStyle(.plain)
        .pointingHandCursorOnHover()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(LearnLanguageWords.spokenTitle(language))
        .accessibilityHint(LearnLanguageWords.help(language))
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }

    /// A radio button's mark: a Violet ring with a dot when chosen.
    private var radioMark: some View {
        ZStack {
            Circle()
                .strokeBorder(isSelected ? Palette.accent : Palette.strongHairline, lineWidth: isSelected ? 1.5 : 1)
            if isSelected {
                Circle()
                    .fill(Palette.accent)
                    .frame(width: 8, height: 8)
            }
        }
        .frame(width: 16, height: 16)
        .accessibilityHidden(true)
    }
}

/// "Preview": works, but its maths words haven't been checked by a native
/// speaker yet. A solid Indigo (info) rim, unlike Sample's dashed one: this
/// is real, only unchecked.
struct SettingsPreviewBadge: View {
    var body: some View {
        Text("Preview")
            .font(.system(size: 10, weight: .semibold))
            .textCase(.uppercase)
            .tracking(0.6)
            .foregroundStyle(CognifyDesign.Palette.secondaryText)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(Capsule().fill(CognifyMeaning.info.tint(opacity: 0.12)))
            .overlay(Capsule().strokeBorder(CognifyMeaning.info.rim, lineWidth: 1))
            .fixedSize()
            .accessibilityLabel("Preview")
            .help("A native speaker hasn't checked these maths words yet.")
    }
}

/// The one line on what Preview means, under the list.
struct SettingsLanguagePreviewNote: View {
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            SettingsPreviewBadge()
                .accessibilityHidden(true)
            Text("A native speaker hasn't checked Cognify's Kannada and Hindi maths words yet, so now and then a word may sound a little off.")
                .font(.caption)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Preview: a native speaker hasn't checked Cognify's Kannada and Hindi maths words yet, so now and then a word may sound a little off.")
    }
}

/// How much English the tutor uses now, in plain words, under the stage
/// menu. (Whether it moves toward English is the switch below it.)
struct SettingsEnglishStageSummary: View {
    let stage: Int
    let language: ExplanationLanguage

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            SettingsEnglishStageSteps(stage: stage, offeredStages: SettingsLanguageWords.offeredStages(for: language))
            Text(SettingsLanguageWords.detail(of: stage, in: language))
                .font(.callout)
                .foregroundStyle(CognifyDesign.Palette.primaryText)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A tutor session under way in the chat on screen keeps its language, voice
/// included, until it ends: said under the list while it differs from the choice.
struct SettingsRunningSessionLanguageNote: View {
    let text: String

    var body: some View {
        Label {
            Text(text)
                .font(.callout)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
        } icon: {
            Image(systemName: "info.circle")
                .foregroundStyle(CognifyMeaning.info.color)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Where the stage sits on the way to English: one segment per stage on
/// offer, lit up to this one, labelled at both ends.
struct SettingsEnglishStageSteps: View {
    let stage: Int
    let offeredStages: [Int]

    var body: some View {
        HStack(spacing: 8) {
            Text("Your language")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
            HStack(spacing: 3) {
                ForEach(offeredStages, id: \.self) { offeredStage in
                    Capsule()
                        .fill(offeredStage <= stage ? CognifyDesign.Palette.accent : CognifyDesign.Palette.strongHairline)
                        .frame(width: 22, height: 4)
                }
            }
            Text("English")
                .font(CognifyDesign.Typography.meta)
                .foregroundStyle(CognifyDesign.Palette.tertiaryText)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Step \((offeredStages.firstIndex(of: stage) ?? 0) + 1) of \(offeredStages.count) toward English")
    }
}

/// The tutor's offer of more English, waiting for a yes or a not now (the
/// same words and buttons as Learn's card). Indigo: information, not a warning.
struct SettingsEnglishStageSuggestionBanner: View {
    let suggestion: LearnEnglishStageSuggestion
    let isSaving: Bool
    let answer: (_ accepts: Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label {
                Text(LearnEnglishStageSuggestion.title)
                    .foregroundStyle(CognifyDesign.Palette.primaryText)
            } icon: {
                Image(systemName: "character.bubble")
                    .foregroundStyle(CognifyMeaning.info.color)
            }
            .font(CognifyDesign.Typography.body.weight(.semibold))
            .accessibilityAddTraits(.isHeader)
            Text(suggestion.detail)
                .font(.callout)
                .foregroundStyle(CognifyDesign.Palette.secondaryText)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Button("Yes, Next Time") { answer(true) }
                    .accessibilityHint("The next session uses more English")
                Button("Not Now") { answer(false) }
                    .accessibilityHint("Keeps explanations as they are")
            }
            .disabled(isSaving)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .meaningBackground(.info, in: RoundedRectangle(cornerRadius: 10, style: .continuous), opacity: 0.1)
        .accessibilityElement(children: .contain)
    }
}
