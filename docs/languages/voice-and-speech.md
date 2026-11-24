# Voice and speech for Kannada and Hindi

Phase 7 groundwork (plan §3 "Voice", §9 phase 7). Checked 2026-11-13 against the live ElevenLabs docs, the macOS 27.2 SDK, and this Mac itself. Every fact has its source and date at the end. Anything marked *(to measure)* needs the app, the user's ElevenLabs key or a permission, so it wasn't tried here.

## The short version

- **Speech-to-text.** Keep ElevenLabs Scribe as the transcriber that counts, pinned to the student's language (`kn`, `hi` or `en`). Add Apple's SpeechTranscriber beside it for instant draft captions and for offline use. On this Mac, Apple has models for en-IN, hi-IN and kn-IN. Only en-IN is installed, and Kannada and Hindi each need a one-time download that Cognify must ask for in Settings.
- **Text-to-speech.** Cognify's current voice can't speak Kannada. The TTS socket it uses (multi-context `stream-input`) only takes Flash v2.5 and Multilingual v2, and neither has Kannada. Hindi works on it today. Kannada needs Eleven v4 Turbo (or v3 Conversational) over a different socket, the Text to Dialogue websocket.
- **Apple's voices** are an emergency fallback only. Kannada has one compact voice and Hindi a super-compact one, plus one larger Hindi voice to download.

## 1. What this Mac reports (2026-11-13, macOS 27.2)

From a query-only probe (it asked the Speech framework and AVSpeechSynthesis what they have; it never downloaded, reserved, or asked for a permission):

| | en-IN | hi-IN | kn-IN |
|---|---|---|---|
| `SpeechTranscriber.supportedLocales` | ✅ en_IN | ✅ hi_IN | ✅ kn_IN |
| `SpeechTranscriber.installedLocales` | ✅ installed | ❌ not installed | ❌ not installed |
| `AssetInventory.status` for Cognify-style process | `.supported` | `.supported` | `.supported` |
| Best audio format | 16 kHz, mono, Int16 | none until installed | none until installed |
| `DictationTranscriber` | ✅ (installed) | ✅ (not installed) | ❌ no Kannada |
| Old `SFSpeechRecognizer` | ✅ on-device | listed, server only | ❌ "Cannot make recognizer for kn-IN" |
| Apple voice installed (`AVSpeechSynthesisVoice`) | Rishi, super-compact | Lekha, super-compact | Soumya, compact |

Other facts from the same probe:
- `SpeechTranscriber.isAvailable` is true.
- It supports 45 locales, including **`mul_IN`, "Multiple languages (India)"**, and bn, gu, ks, mai, ml, mr, ne, or, pa, ta, te and ur (all `_IN`). Nothing documents what `mul_IN` writes for code-mixed speech. It could be the best on-device option for Kanglish and Hinglish, so measure it before offering it.
- `AssetInventory.maximumReservedLocales` is 5. The probe's process had reserved none.
- en_IN is in `installedLocales`, yet `AssetInventory.status` still says `.supported` (not `.installed`). Apple's AssetInventory docs say an app reserves a locale and asks for an installation request, and that the request "may finish immediately" when the assets are already on the system. So the status is per app, and the model on disk came from the system or another app. For en-IN, Cognify should only need a reservation, not a download *(to measure)*.
- The system's voice catalog (`/System/Library/AssetsV2`) also lists **Neel**, a male hi-IN voice of about 840 MB, and **Veena**, an en-IN voice of about 120 MB, as downloadable. It lists nothing larger for Kannada.
- `SFSpeechRecognizer.authorizationStatus()` is "not determined" (0). Apple doesn't say whether SpeechAnalyzer needs the Speech Recognition permission. Third-party guides ask for it, and Cognify's Info.plist has no `NSSpeechRecognitionUsageDescription` yet *(to measure)*.

**What this means:** SpeechTranscriber is the only on-device route to Kannada on this Mac. DictationTranscriber and the old recognizer don't have it.

## 2. Apple SpeechTranscriber (checked in the macOS 27.2 SDK's `Speech.swiftinterface`)

What `Cognify/OnDeviceSpeechTranscriber.swift` uses, all available from macOS 26:
- `SpeechTranscriber(locale:preset: .progressiveTranscription)`. The preset turns on `volatileResults` (draft results that later ones replace) and `fastResults`.
- `SpeechTranscriber.isAvailable`, `supportedLocales`, `installedLocales` and `supportedLocale(equivalentTo:)` (it maps `kn-IN` to `kn_IN`).
- `AssetInventory.status(forModules:)` with these states: `unsupported`, `supported`, `downloading`, `installed`. Also `assetInstallationRequest(supporting:)` → `downloadAndInstall()`, plus `reserve(locale:)`, `release(reservedLocale:)`, `reservedLocales` and `maximumReservedLocales`.
- `SpeechAnalyzer(modules:options:)`, with `Options(priority:modelRetention: .lingering)` so the model stays warm between presses. Then `prepareToAnalyze(in:)`, `start(inputSequence:)`, `finalizeAndFinishThroughEndOfInput()` and `cancelAndFinishNow()`.
- `SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith:considering:)`. **New in macOS 27:** `AnalyzerInputConverter(analyzerFormat:)` turns buffers into `AnalyzerInput`s in the analyzer's format.
- `AnalysisContext.contextualStrings[.general]` lets the analyzer take hint phrases (key maths terms, say). Whether SpeechTranscriber honours them, as dictation does, isn't documented *(to measure)*.
- Each result has a `range`, `text` (an AttributedString) and `isFinal`. Volatile results replace each other, and a final one settles its stretch of audio.

## 3. ElevenLabs Scribe (speech-to-text)

**Models** (docs, 2026-11-13):
- `scribe_v2_realtime` is what Cognify uses now (Fast mode). The docs give a median of about 150 ms to a committed transcript.
- `scribe_v1` is used for Accurate mode. `scribe_v2` is the batch model.
- **`scribe_v3` (batch) and `scribe_v3_live` (realtime) shipped on 2026-11-10.** Upgrading is a model-ID change.
  - ElevenLabs claims 27% fewer word errors than v2 on FLEURS. For Scribe v3 Live it claims 44% lower semantic WER than v2 Realtime, and 36% lower semantic WER for Hindi.
  - It adds a **multilingual mode** for speech that switches language mid-sentence. The launch post names Hindi-English callers in India as the reason.
  - It adds a keyterm library of up to 10,000 terms, consulted only when it hears a likely match.

**Language codes.** The realtime socket's `language_code` takes ISO 639-1 or ISO 639-3, so Kannada is `kn` or `kan` and Hindi is `hi` or `hin`. The capabilities page lists ISO 639-3 codes.

**Quality.**

| | Kannada | Hindi |
|---|---|---|
| ElevenLabs' own tiers (Scribe v2) | **Excellent**, ≤ 5% WER | **High accuracy**, 5–10% WER |
| Independent: JoshTalks "Voice of India" (Aug 2026 draft; unscripted telephone speech; OI-WER, which accepts spelling variants) | **14.0%** | **5.9%** |
| Best system in that benchmark | Saaras v3 (Sarvam): 8.8% | Saaras v3: 3.8% |

So Kannada is weaker than ElevenLabs' tier suggests on real, noisy speech. JoshTalks also measured a 2.8% wrong-script rate for Kannada, mostly Telugu output. Hindi is strong.

**Code-mixing.** Since the April 2026 Scribe v2 upgrade, English words stay in Latin script whether the language code is English, Hindi or unset. ElevenLabs gives Kannada-English as an example. That's what Cognify wants: the key terms arrive as English words.

The realtime socket also has `multilang_mode` (boolean) and `secondary_languages` (array). They are listed in the API reference but not explained *(to measure with `scribe_v3_live`)*.

**Keyterms.** Realtime takes up to 50 terms of 20 characters each; batch takes up to 1,000 of 50 characters. This is a natural place for the current skill's glossary terms ("denominator", "derivative"). Keyterm prompting costs extra.

## 4. ElevenLabs text-to-speech

| Model | Kannada | Hindi | Latency (vendor median) | Works on Cognify's current socket (`…/text-to-speech/{voice}/multi-stream-input`) |
|---|---|---|---|---|
| `eleven_flash_v2_5` (Cognify today) | ❌ | ✅ | ~100 ms | ✅ |
| `eleven_multilingual_v2` | ❌ | ✅ | higher than Flash | ✅ |
| `eleven_v3` | ✅ | ✅ | not stated | ❌ |
| `eleven_v3_conversational` | ✅ | ✅ | ~165 ms | ❌. Uses the **Text to Dialogue multi-context** socket, 1 voice, ≤ 5 contexts |
| **`eleven_v4_turbo`** (2026-09-28) | ✅ | ✅ | ~100 ms inference, ~150 ms to first speech over a websocket | ❌. Uses the **Text to Dialogue** socket `wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input`, 1 registered voice, single stream (no multi-context for v4) |
| `eleven_v4` | ✅ | ✅ | not stated | ❌. Text to Dialogue HTTP API, long-form |

The docs say plainly: "No `eleven_v3` or `eleven_v4` on this endpoint" (the TTS websocket).

How the Text to Dialogue socket differs from what `ElevenLabsStreamingSpeechPlayer` speaks today:
- The first message registers `voices`.
- Text goes in as `inputs: [{text, voice_id}]`.
- The server buffers about 40 characters and 8 words unless it gets a `flush`. Cognify already flushes per sentence.
- `close_socket` ends the stream.
- The inactivity timeout is a fixed 20 s, reset by `keep_alive`. The TTS socket's limit is configurable to 180 s.
- `sync_alignment=true` returns `alignment.chars`, one Unicode scalar per element (ಸ, ್ and ಕ arrive separately), joining to exactly the text sent: trailing space, English words and digits included, with or without `language_code=kn`. A sentence's first and last audio messages carry no alignment. So the English voice's way of keeping the pointer in step works unchanged (measured 2026-11-13).
- `pcm_24000` is accepted (measured), the same 24 kHz mono PCM16 as the English voice. The full format list (pcm_8000…pcm_48000, mp3, opus, ulaw, alaw; pcm_44100 needs Pro) is in the Text to Dialogue stream reference.
- First audio came 195–504 ms after the text on a socket opened 1.5 s ahead, as at push-to-talk arming; connecting took 310–435 ms; messages were at most 67 KB. `is_final_audio_for_turn` follows each flushed sentence, and `is_final` comes about 120 ms after `close_socket` (measured 2026-11-13, 3 Kannada sentences from this Mac, the user's voice).

**Voices.**
- ElevenLabs advises choosing "a voice with an accent that matches your target language and region".
- Text to Dialogue can use a Professional Voice Clone as an Instant Voice Clone (`use_pvc_as_ivc`).
- How the user's own clone sounds in Kannada and Hindi is unknown *(to measure: a few sentences each, with English key terms mixed in)*.

**Code-mixed text.** The v4 page lists "Maintains consistent voice quality across language switches" as a use case. That's a vendor claim, not a test. `language_code` (ISO 639-1) exists on the TTS socket for enforcement. With Kanglish it's unclear whether forcing `kn` makes the English terms sound Kannada-accented, or leaving it unset makes Kannada words sound English *(to measure both)*.

**Numbers.** Flash v2.5 doesn't normalize numbers by default (Enterprise only). The persona already writes numbers as they're said in English replies. For Kannada and Hindi, see the explanation pipeline (`explanation-pipeline.md` §6).

## 5. Apple's on-device voices (fallback)

- Installed now: **Soumya** (kn-IN, compact), **Lekha** (hi-IN, super-compact), **Rishi** (en-IN, super-compact).
- Downloadable, per the system's voice catalog: **Neel** (hi-IN, male, ~840 MB) and **Veena** (en-IN, ~120 MB).
- The user downloads voices themselves in System Settings → Accessibility → Spoken Content → System Voice → Manage Voices.
- Compact voices sound clearly robotic (plan §11). Use them only when ElevenLabs is unreachable, and say so on screen.

## 6. Recommendation for Phase 7's settings

**Settings → Language** (new section):

| Setting | Choices | Default | Notes |
|---|---|---|---|
| Explanation language | English · ಕನ್ನಡ (Kannada) · हिन्दी (Hindi) · Kanglish · Hinglish | English | Picked per student at onboarding (plan §8 item 9). Key terms stay English in all of them (rule 22). |
| Move toward English | On / Off | On for the lateral-entry and board-switch tracks | Their exams and books are in English (see `explanation-pipeline.md` §5). |
| On-device speech | One row per language: state + **Turn on** / **Remove** | — | Shows `OnDeviceSpeechAssetState.settingsDescription`. **Turn on** calls `OnDeviceSpeechTranscriber.prepareLanguage`, which can download. **Remove** calls `releaseLanguage`. |

**What each choice selects:**

| Explanation language | Scribe `language_code` | On-device locale | TTS |
|---|---|---|---|
| English | `en` (today's behaviour) | en-IN | `eleven_flash_v2_5`, TTS multi-context socket (today) |
| Hindi or Hinglish | `hi` (English words stay Latin) | hi-IN | Start with `eleven_flash_v2_5` (no new transport). Compare with `eleven_v4_turbo` on samples, and switch if v4 is clearly better. |
| Kannada or Kanglish | `kn` | kn-IN | **`eleven_v4_turbo` over Text to Dialogue** (the only fast Kannada voice). Needs a second speech-player transport. |
| any, ElevenLabs unreachable | — | that language's on-device model (if Ready) | AVSpeechSynthesizer: Soumya / Lekha / Rishi, with a "voice offline" notice |

**Try `scribe_v3_live`** in place of `scribe_v2_realtime` for all languages. Use `multilang_mode` for the two mixes once it's measured.

**Use keyterms:** pass the current skill's English glossary terms (≤ 50, ≤ 20 characters each) to Scribe, and the same list as `contextualPhrases` to the on-device session.

## 7. How the on-device transcriber should be wired (not done yet)

`OnDeviceSpeechTranscriber` mirrors `ElevenLabsScribeSession`, so the coordinator can feed both from the recorder's one `onPCM16AudioChunk` callback:

1. **At arming** (fn held for 150 ms), when the student's language is `.ready`:
   - start `OnDeviceSpeechTranscriber.startSession(language:contextualPhrases:)` alongside the Scribe session;
   - forward every PCM16 chunk to both (`appendPCM16Audio` on each).
   - Audio that arrives while the model loads is buffered, so nothing is lost.
2. **Draft captions.** Consume `session.transcriptUpdates` on the main actor.
   - Show `update.transcriptText` as the pill's live words until Scribe's first partial arrives, then switch to Scribe's. The message that gets sent is Scribe's, and showing two different texts would confuse.
   - Log both first-caption times: `CognifyDebugLog` already records "first result after N ms" for on-device.
3. **Key release.** Call `requestFinalTranscript()` on both sessions.
   - Send Scribe's committed transcript.
   - If Scribe failed (no key, a socket error, or no `session_started` within about 1.5 s), send the on-device final instead. That's the offline fallback, and its `isFinalTranscript` update is guaranteed within 3 s.
   - When both arrive, prefer Scribe. Log both for comparison.
4. **A chord, cancel or superseded press:** `cancel()` both.
5. **Settings:**
   - show `OnDeviceSpeechTranscriber.availability(of:)` per language;
   - **Turn on** → `prepareLanguage` (only ever from that button; never from the talk key);
   - log `localeReport().debugSummary` at launch.
6. **Permission.** Decide whether SpeechAnalyzer needs Speech Recognition (try it in the app with the permission not yet granted). If it does, add `NSSpeechRecognitionUsageDescription` and a Settings → Permissions row. Never ask from the talk key, as with the microphone.

## 8. Still to measure (needs the app, a key or a permission)

- [ ] Does en-IN become `.installed` after `prepareLanguage` without downloading? How large are the hi-IN and kn-IN downloads, and how long do they take?
- [ ] Does SpeechAnalyzer run without the Speech Recognition permission?
- [ ] On-device first-caption latency and word error rate in en-IN, hi-IN and kn-IN, on the user's own voice and room (as Curzor measured Scribe: clean sentences mixed with real room noise at 0 and −6 dB SNR).
- [ ] What `mul_IN` writes for Kanglish and Hinglish: scripts, and whether English terms stay in Latin.
- [ ] Scribe `scribe_v3_live` versus `scribe_v2_realtime` on Kannada and Hindi; what `multilang_mode` and `secondary_languages` do.
- [x] `eleven_v4_turbo` over Text to Dialogue: `pcm_24000` is accepted (measured 2026-11-13).
- [x] `eleven_v4_turbo` over Text to Dialogue: per-character alignment, one Unicode scalar per element, joining to exactly the text sent (measured 2026-11-13).
- [x] `eleven_v4_turbo` over Text to Dialogue: first audio 195–504 ms after the text on a socket opened ahead, connect 310–435 ms (3 samples from this Mac, 2026-11-13; a voice turn in the app still needs timing, from the 🔊 "Text to Dialogue: first audio arrived N ms after the first sentence" log line and voice-latency-log.jsonl).
- [ ] How the user's clone sounds in Kannada and Hindi with English terms mixed in. Three samples are saved for the user to judge (`docs/languages/voice-samples/kannada-fractions.wav`, a Kannada sentence with "fractions"; `docs/languages/voice-samples/kanglish-language-unset.wav` and `docs/languages/voice-samples/kanglish-language-kn.wav`, the same Kanglish sentence with digits, language left unset and then forced to `kn`). Until then the app's Kannada voice leaves `language_code` unset.
- [ ] `language_code` forced versus unset for Kanglish and Hinglish TTS (Kanglish: compare `docs/languages/voice-samples/kanglish-language-unset.wav` with `docs/languages/voice-samples/kanglish-language-kn.wav`).

## 9. What the app does now (2026-11-13, not yet run in the app)

- **Settings → Language** offers English, Kannada, Kanglish, Hindi and Hinglish (the four Indian choices marked Preview until a native speaker has checked the glossary), and for Kannada and Hindi how much English the tutor uses (the English stage, `explanation-pipeline.md` §5) in plain words. It saves through `learner_set_language`; a stage the tutor suggests after a session waits there and on Learn for a yes or a not now.
- **The voice pipeline follows the bridge's speech choice** (`learner_get`'s `speech`, from `speechChoiceFor`), read by `VoiceLanguageChoice` (`Cognify/ElevenLabsVoiceLanguage.swift`, checked by `tools/swift-checks/VoiceLanguageChoiceChecks.swift`). With no choice yet, or anything it doesn't recognise, it's English: the pipeline as it was.
- **Except in a tutor session already running in another language** (review fix voice-2, 2026-11-13). The bridge fixes a session's language when it's planned and writes every brief of it in that language (`tutorSessions.ts`, `sessionLanguageProfile`), even after Settings → Language changes, and "carry on" resumes today's unfinished session in it. So while the chat on screen holds a running session (`TutorStateView.language`, status running or not started) in a language other than the saved one, the voice and Scribe follow the session: a Kannada session switched to English in Settings stays on the Kannada voice and Scribe `kn` until it ends (`VoiceLanguageChoice.forChat`, the session's language mapped as `speechChoiceFor` does). Every other chat, a session in the saved language, and a finished session's chat follow the saved choice. Settings says so under the list while it applies ("The session you're in carries on in Kannada, voice included, until it ends.").
- **Speech-to-text:** Scribe, realtime (Fast) and batch (Accurate), is pinned to `en`, `kn` or `hi`, chosen at each press. The model stays `scribe_v2_realtime` whatever `speechToText.model` says, until v3 Live is measured (§8).
- **Text-to-speech:** Kannada and Kanglish are spoken by `ElevenLabsDialogueSpeechPlayer` (eleven_v4_turbo over Text to Dialogue), made the first time a reply needs it; English, Hindi and Hinglish stay on the Flash player. The coordinator switches voices only between replies: as a reply's speech begins, and when the talk key arms while nothing is speaking. A reply paused by a hold that turns out to be fn+S resumes in its own voice. The Kannada voice's standby socket opens at arming, and also when a lesson unit queues behind a reply that's still playing (nobody pressed a key, so nothing else would open it).
- **`language_code` stays unset** on both voices, even where the bridge sends one (`kn` for Kannada, `hi` for Hindi), until the user has compared the saved samples (lead decision C8). Flipping `VoiceLanguageChoice.textToDialogueForcesLanguageCode` gives Kannada `kn`; Kanglish stays unset, as the bridge sends it. Hindi on Flash is the same open question (§8, last item).
- **Not wired yet:**
  - the on-device transcriber (§7): `VoiceLanguageChoice.onDeviceSpeechLanguage` already names the locale, but no session starts from the talk key until it's known whether SpeechAnalyzer needs the Speech Recognition permission (the Info.plist has no `NSSpeechRecognitionUsageDescription`);
  - Scribe keyterms: the bridge doesn't send the terms in play to the app;
  - speakable notation (`verbalizeNotationForSpeech`): the bridge doesn't send a spoken form of each sentence yet.

## Sources (all read 2026-11-13)

- ElevenLabs, Models overview: https://elevenlabs.io/docs/overview/models
- ElevenLabs, Speech to Text capabilities (tiers and language codes): https://elevenlabs.io/docs/capabilities/speech-to-text
- ElevenLabs, Realtime speech-to-text API reference: https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
- ElevenLabs, Text to Speech capabilities: https://elevenlabs.io/docs/capabilities/text-to-speech
- ElevenLabs, Multi-context TTS websocket reference: https://elevenlabs.io/docs/api-reference/text-to-speech/v-1-text-to-speech-voice-id-multi-stream-input
- ElevenLabs, "TTS vs TTD websockets": https://elevenlabs.io/docs/eleven-api/guides/how-to/websockets/tts-vs-ttd-websockets
- ElevenLabs, "Realtime Text to Dialogue": https://elevenlabs.io/docs/eleven-api/guides/how-to/websockets/realtime-tdd
- ElevenLabs changelog, 2026-09-28 (Eleven v4, v4 Turbo): https://elevenlabs.io/docs/changelog/2026/9/28
- ElevenLabs blog, "Scribe v3" (2026-11-10): https://elevenlabs.io/blog/scribe-v3
- ElevenLabs blog, "Scribe v2 just got an upgrade" (2026-04-02, code-switching): https://elevenlabs.io/blog/scribe-v2-just-got-an-upgrade
- JoshTalks, Voice of India benchmark report (draft, Aug 2026): https://elevenlabsreport.ai.joshtalks.com/
- Apple, AssetInventory, SpeechAnalyzer, SpeechTranscriber docs: https://developer.apple.com/documentation/speech
- macOS 27.2 SDK: `Speech.framework/…/Speech.swiftmodule/arm64e-apple-macos.swiftinterface`
- This Mac: the query-only probe (`SpeechLocaleProbe.swift`, run from a temp folder), and `/System/Library/AssetsV2/com_apple_MobileAsset_VoiceServices_CombinedVocalizerVoices` for the voice catalog.
