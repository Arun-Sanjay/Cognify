//
//  SettingsView.swift
//  Curzor
//
//  Settings, as a standard macOS grouped form: the model, voice (microphone,
//  transcription, ElevenLabs voice and key), screenshots, the shortcuts, and
//  permissions. Keys live in the gitignored curzor.local.json and are only
//  ever shown masked; the file is read at launch, so key and voice changes
//  apply after a restart.
//

import AppKit
import SwiftUI

struct SettingsView: View {
    @ObservedObject var companionCoordinator: CompanionCoordinator

    @State private var voiceIDText = CurzorLocalConfiguration.shared.elevenLabsVoiceID ?? ""
    @State private var isEditingAPIKey = false
    @State private var newAPIKeyText = ""
    @State private var saveResultMessage: String?
    @State private var hasUnappliedChanges = false

    private let launchConfiguration = CurzorLocalConfiguration.shared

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
                    Text("Curzor \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")")
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Quit Curzor") { NSApp.terminate(nil) }
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 520, height: 680)
        .preferredColorScheme(.dark)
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
            Text("Claude")
        } footer: {
            Text("Used for every reply. Sonnet is the best mix of speed and quality.")
        }
    }

    // MARK: - Voice

    private var voiceSection: some View {
        Section("Voice") {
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
                .font(CurzorDesign.Typography.code)
            LabeledContent("API key") {
                if isEditingAPIKey {
                    SecureField("Paste the new key", text: $newAPIKeyText)
                        .frame(maxWidth: 240)
                } else {
                    HStack(spacing: 10) {
                        Text(CurzorLocalConfiguration.masked(launchConfiguration.elevenLabsAPIKey))
                            .font(CurzorDesign.Typography.code)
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
                    Button("Restart Curzor", action: restartCurzor)
                }
                Button("Save", action: saveElevenLabsSettings)
                    .disabled(!hasEditsToSave)
                    .keyboardShortcut(.defaultAction)
            }
        } header: {
            Text("ElevenLabs")
        } footer: {
            Text("Stored in curzor.local.json, which is never committed. Changes apply after a restart.")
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
            try CurzorLocalConfiguration.saveElevenLabsSettings(
                apiKey: trimmedKey.isEmpty ? nil : trimmedKey,
                voiceID: trimmedVoiceID.isEmpty ? nil : trimmedVoiceID
            )
            saveResultMessage = "Saved. Restart Curzor to use it."
            hasUnappliedChanges = true
            isEditingAPIKey = false
            newAPIKeyText = ""
        } catch {
            saveResultMessage = "Couldn't save: \(error.localizedDescription)"
        }
    }

    /// Opens a fresh copy of the app, then quits this one.
    private func restartCurzor() {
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
        } header: {
            Text("Companion")
        } footer: {
            Text("Off: the pointer appears only while you talk to Curzor and while it points at something. On: it stays next to your cursor, and hides while you type, like the cursor does.")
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
            Text("Screenshots")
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
            Text("Canvas")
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
        Section("Shortcuts") {
            LabeledContent("Talk") { shortcutLabel("Hold ⌃ ⌥") }
            LabeledContent("Attach a screenshot to your next message") { shortcutLabel("⌃ ⌥ S") }
            LabeledContent("Stop a reply while it speaks") { shortcutLabel("⌃ ⌥") }
            LabeledContent("Close the island") { shortcutLabel("esc") }
        }
    }

    private func shortcutLabel(_ keys: String) -> some View {
        Text(keys)
            .font(.system(size: 12, weight: .medium, design: .rounded))
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(Color.white.opacity(0.08)))
    }

    // MARK: - Permissions

    private var permissionsSection: some View {
        Section("Permissions") {
            permissionRow(
                title: "Microphone",
                detail: "To hear you while you hold Control + Option",
                isGranted: companionCoordinator.hasMicrophonePermission,
                grantAction: companionCoordinator.requestMicrophonePermission
            )
            permissionRow(
                title: "Accessibility",
                detail: "To notice Control + Option from any app",
                isGranted: companionCoordinator.hasAccessibilityPermission,
                grantAction: companionCoordinator.requestAccessibilityPermission
            )
            permissionRow(
                title: "Screen Recording",
                detail: "For screenshots (reopen Curzor after granting)",
                isGranted: companionCoordinator.hasScreenRecordingPermission,
                grantAction: companionCoordinator.requestScreenRecordingPermission
            )
        }
    }

    private func permissionRow(title: String, detail: String, isGranted: Bool, grantAction: @escaping () -> Void) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            if isGranted {
                Label("Granted", systemImage: "checkmark.circle.fill")
                    .labelStyle(.titleAndIcon)
                    .foregroundStyle(.green)
            } else {
                Button("Grant", action: grantAction)
            }
        }
    }
}
