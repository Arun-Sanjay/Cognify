//
//  CognifyLocalConfiguration.swift
//  Cognify
//
//  Machine-local configuration that must never be committed: the path to
//  Node and the ElevenLabs key/voice. It lives in `cognify.local.json` at the
//  repo root, which is gitignored (`cognify.local.example.json` shows the shape).
//
//  This app is built and run from this checkout on one machine only, so we
//  locate the repo root from this source file's compile-time path. That also
//  tells us where the Claude bridge lives (`bridge/dist/src/main.js`).
//

import Foundation

struct CognifyLocalConfiguration: Decodable {
    /// Absolute path to the `node` binary that runs the Claude bridge.
    /// Optional: when missing we look in the usual install locations.
    let nodeExecutablePath: String?
    let elevenLabsAPIKey: String?
    let elevenLabsVoiceID: String?

    /// Repo root, derived from where this file sat when the app was compiled.
    static let repositoryRootDirectoryURL: URL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // Cognify/
        .deletingLastPathComponent() // repo root

    static let configurationFileURL = repositoryRootDirectoryURL.appendingPathComponent("cognify.local.json")

    /// The built canvas page (canvas-web/: `npm install && npm run build`), served by CanvasWebView.swift.
    static let canvasWebDistDirectoryURL = repositoryRootDirectoryURL
        .appendingPathComponent("canvas-web", isDirectory: true)
        .appendingPathComponent("dist", isDirectory: true)

    static let bridgeEntryPointURL = repositoryRootDirectoryURL
        .appendingPathComponent("bridge/dist/src/main.js")

    /// Loaded once at launch. A missing or malformed file yields an empty
    /// configuration so the app still starts and can explain what's missing.
    static let shared: CognifyLocalConfiguration = {
        do {
            let configurationData = try Data(contentsOf: configurationFileURL)
            return try JSONDecoder().decode(CognifyLocalConfiguration.self, from: configurationData)
        } catch {
            print("⚠️ Cognify: could not read \(configurationFileURL.path): \(error.localizedDescription)")
            return CognifyLocalConfiguration(nodeExecutablePath: nil, elevenLabsAPIKey: nil, elevenLabsVoiceID: nil)
        }
    }()

    /// The key as Settings shows it: "sk_…a1b2" (never the whole key).
    static func masked(_ secret: String?) -> String {
        guard let secret, !secret.isEmpty else { return "Not set" }
        guard secret.count > 8 else { return String(repeating: "•", count: secret.count) }
        return "\(secret.prefix(3))…\(secret.suffix(4))"
    }

    /// Writes the ElevenLabs key and voice back to cognify.local.json, keeping
    /// every other entry in the file. nil leaves a value unchanged. The app
    /// reads the file at launch, so changes apply after a restart.
    static func saveElevenLabsSettings(apiKey: String?, voiceID: String?) throws {
        var configurationObject: [String: Any] = [:]
        if let existingData = try? Data(contentsOf: configurationFileURL),
           let existingObject = try JSONSerialization.jsonObject(with: existingData) as? [String: Any] {
            configurationObject = existingObject
        }
        if let apiKey { configurationObject["elevenLabsAPIKey"] = apiKey }
        if let voiceID { configurationObject["elevenLabsVoiceID"] = voiceID }
        var configurationData = try JSONSerialization.data(withJSONObject: configurationObject, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        configurationData.append(contentsOf: Array("\n".utf8))
        try configurationData.write(to: configurationFileURL, options: .atomic)
    }

    // MARK: - Claude sign-in (read by the bridge; shown in Settings)

    /// The repo-root `.env` (gitignored; `.env.example` shows the shape). The
    /// bridge reads it (bridge/src/claudeAuthentication.ts): COGNIFY_CLAUDE_AUTH
    /// is `api_key` (default, ANTHROPIC_API_KEY) or `subscription` (the Claude
    /// Code terminal login). The app only reads it, to describe it in Settings.
    static let claudeEnvironmentFileURL = repositoryRootDirectoryURL.appendingPathComponent(".env")

    /// KEY=VALUE lines from `.env`; comments, blank lines and quotes are ignored.
    private static func readClaudeEnvironmentFileVariables() -> [String: String] {
        guard let fileContents = try? String(contentsOf: claudeEnvironmentFileURL, encoding: .utf8) else { return [:] }
        var variables: [String: String] = [:]
        for rawLine in fileContents.split(whereSeparator: \.isNewline) {
            var line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.isEmpty || line.hasPrefix("#") { continue }
            if line.hasPrefix("export ") { line = String(line.dropFirst("export ".count)) }
            guard let equalsIndex = line.firstIndex(of: "=") else { continue }
            let name = line[..<equalsIndex].trimmingCharacters(in: .whitespaces)
            var value = line[line.index(after: equalsIndex)...].trimmingCharacters(in: .whitespaces)
            if value.count >= 2, let first = value.first, first == value.last, first == "\"" || first == "'" {
                value = String(value.dropFirst().dropLast())
            }
            variables[name] = value
        }
        return variables
    }

    /// How Claude signs in, as Settings shows it. Read when Settings opens; the
    /// bridge reads `.env` at launch, so a change applies after a restart.
    static func claudeSignInDescription() -> String {
        let variables = readClaudeEnvironmentFileVariables()
        let mode = variables["COGNIFY_CLAUDE_AUTH"].flatMap { $0.isEmpty ? nil : $0 } ?? "api_key"
        switch mode {
        case "subscription":
            return "Your Claude Code login (terminal /login)"
        case "api_key":
            guard let apiKey = variables["ANTHROPIC_API_KEY"], !apiKey.isEmpty else {
                return "API key not set: add ANTHROPIC_API_KEY to .env"
            }
            return "Anthropic API key \(masked(apiKey))"
        default:
            return "Unknown COGNIFY_CLAUDE_AUTH \"\(mode)\" in .env"
        }
    }

    /// The configured Node path if it exists, otherwise the first Node found
    /// in the common install locations (GUI apps don't inherit the shell PATH).
    func resolveNodeExecutablePath() -> String? {
        let homeDirectoryPath = FileManager.default.homeDirectoryForCurrentUser.path
        let candidateNodePaths = [
            nodeExecutablePath,
            "\(homeDirectoryPath)/.local/bin/node",
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
        ].compactMap { $0 }

        return candidateNodePaths.first { candidateNodePath in
            FileManager.default.isExecutableFile(atPath: candidateNodePath)
        }
    }
}
