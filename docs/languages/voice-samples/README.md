# Kannada voice samples (to listen to)

Three short clips from the live probe on 2026-11-13: your ElevenLabs voice, `eleven_v4_turbo` over Text to Dialogue, `pcm_24000`.

| File | Text | Language code |
|---|---|---|
| `kannada-fractions.wav` | ನಮಸ್ಕಾರ! ಇವತ್ತು ನಾವು fractions ಬಗ್ಗೆ ಕಲಿಯೋಣ. | unset |
| `kanglish-language-unset.wav` | ಮೇಲಿನ 3 numerator, ಕೆಳಗಿನ 4 denominator. | unset |
| `kanglish-language-kn.wav` | ಮೇಲಿನ 3 numerator, ಕೆಳಗಿನ 4 denominator. | `kn` |

What to decide: compare the last two. If the `kn` one sounds better (the digits and the English words included), set `VoiceLanguageChoice.textToDialogueForcesLanguageCode = true` in `Cognify/ElevenLabsVoiceLanguage.swift` (Kannada then forces `kn`, Kanglish stays unset) and flip the C8 check in `tools/swift-checks/VoiceLanguageChoiceChecks.swift` (`checkTheKannadaVoiceLeavesItsLanguageUnset`). Until then the Kannada voice sends no language code.
