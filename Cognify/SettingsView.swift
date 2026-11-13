//
//  SettingsView.swift
//  Cognify
//
//  Settings, as a standard macOS grouped form: the model, voice (microphone,
//  transcription, ElevenLabs voice and key), screenshots, the shortcuts (the
//  talk key: fn or Right Option, applied live), and permissions. Keys live in the gitignored cognify.local.json and are only
//  ever shown masked; the file is read at launch, so key and voice changes
//  apply after a restart.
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

    private let launchConfiguration = CognifyLocalConfiguration.shared

    var body: some View {
        Form {
            claudeSection
            voiceSection
            elevenLabsSection
            companionSection
            screenshotSection
            canvasSection
            shortcutsSection
            permissionsSection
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
