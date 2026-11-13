// Which speech-to-text and text-to-speech each explanation language uses
// (explanation-pipeline.md §7; the facts, checked 2026-11-13, are in
// voice-and-speech.md §3, §4 and §6):
//
// | Language            | Scribe language_code | On-device locale | Voice                                                   |
// |---------------------|----------------------|------------------|---------------------------------------------------------|
// | English             | en                   | en-IN            | eleven_flash_v2_5 on the multi-context TTS socket (today) |
// | Hindi, Hinglish     | hi                   | hi-IN            | eleven_flash_v2_5 on the same socket (it speaks Hindi)  |
// | Kannada, Kanglish   | kn                   | kn-IN            | eleven_v4_turbo on the Text to Dialogue socket          |
//
// Flash v2.5 and Multilingual v2 are the only models Cognify's TTS socket
// takes, and neither has Kannada; v4 Turbo has it, over Text to Dialogue only.
// Scribe keeps English words in Latin script whatever the code, so pinning
// kn or hi still gives "denominator" back as an English word.
//
// Still to measure, so they're options rather than fixed: Scribe v3 Live
// (shipped 2026-11-10) and its multilingual mode for the mixes; v4 Turbo for
// Hindi; and whether a mix sounds better with the TTS language_code forced
// (kn, hi) or unset. Pure: the app or bridge decides when to apply it.

import { indicLanguageOf, isMixedLanguage, type ExplanationLanguage } from "./languageTypes.js";
import type { GlossaryTerm } from "./languageTypes.js";

export type ScribeModel = "scribe_v2_realtime" | "scribe_v3_live";
export type TextToSpeechModel = "eleven_flash_v2_5" | "eleven_v4_turbo";
/**
 * tts-multi-context: wss://api.elevenlabs.io/v1/text-to-speech/{voice}/multi-stream-input (ElevenLabsStreamingSpeechPlayer);
 * text-to-dialogue: wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input (the Kannada voice).
 */
export type TextToSpeechTransport = "tts-multi-context" | "text-to-dialogue";
export type SpeechLanguageCode = "en" | "hi" | "kn";
export type OnDeviceLocale = "en-IN" | "hi-IN" | "kn-IN";

export interface SpeechToTextChoice {
  model: ScribeModel;
  /** Scribe realtime's `language_code`, pinned so a noisy room can't drift it into another language. */
  languageCode: SpeechLanguageCode;
  /** scribe_v3_live's multilingual mode, for speech that switches language mid-sentence (the mixes, when trialled). */
  multilingualMode: boolean;
  /** The same language for Apple's on-device transcriber (OnDeviceSpeechLanguage's raw values). */
  onDeviceLocale: OnDeviceLocale;
}

export interface TextToSpeechChoice {
  model: TextToSpeechModel;
  transport: TextToSpeechTransport;
  /** The socket's `language_code`; null leaves it unset (the model detects the language), as English does today. */
  languageCode: SpeechLanguageCode | null;
}

export interface SpeechChoice {
  speechToText: SpeechToTextChoice;
  textToSpeech: TextToSpeechChoice;
}

export interface SpeechChoiceOptions {
  /** Trial Scribe v3 Live in place of v2 Realtime (voice-and-speech.md §6). Default false. */
  useScribeV3Live?: boolean;
  /** Use v4 Turbo for Hindi too, if it sounds clearly better on the user's samples. Default false: Flash v2.5. */
  hindiOnV4Turbo?: boolean;
  /** Force the TTS language_code for a mix (kn, hi) instead of leaving it unset. Default false (to measure, §7). */
  forceLanguageCodeForMixes?: boolean;
}

/** The speech-to-text and text-to-speech settings for one explanation language. */
export function speechChoiceFor(language: ExplanationLanguage, options: SpeechChoiceOptions = {}): SpeechChoice {
  const indic = indicLanguageOf(language);
  const code: SpeechLanguageCode = indic === "kannada" ? "kn" : indic === "hindi" ? "hi" : "en";
  const isMix = isMixedLanguage(language);
  const speechToText: SpeechToTextChoice = {
    model: options.useScribeV3Live ? "scribe_v3_live" : "scribe_v2_realtime",
    languageCode: code,
    multilingualMode: Boolean(options.useScribeV3Live) && isMix,
    onDeviceLocale: code === "kn" ? "kn-IN" : code === "hi" ? "hi-IN" : "en-IN",
  };
  const onV4 = indic === "kannada" || (indic === "hindi" && Boolean(options.hindiOnV4Turbo));
  const textToSpeech: TextToSpeechChoice = {
    model: onV4 ? "eleven_v4_turbo" : "eleven_flash_v2_5",
    transport: onV4 ? "text-to-dialogue" : "tts-multi-context",
    languageCode: indic === null ? null : isMix && !options.forceLanguageCodeForMixes ? null : code,
  };
  return { speechToText, textToSpeech };
}

/** Scribe realtime's limits on keyterms (voice-and-speech.md §3). */
export const maximumKeyterms = 50;
export const maximumKeytermCharacters = 20;

/**
 * The current skill's English key terms as Scribe keyterms, and the same list
 * for the on-device session's contextual phrases (§7): every English form
 * that fits, in the order given, deduplicated, at most 50 of 20 characters.
 * The transcriber is then more likely to hear "denominator" in a Kannada
 * sentence as that word.
 */
export function speechKeyterms(terms: readonly GlossaryTerm[]): string[] {
  const keyterms: string[] = [];
  for (const term of terms) {
    for (const form of term.englishForms) {
      if (keyterms.length >= maximumKeyterms) return keyterms;
      if (form.length > maximumKeytermCharacters) continue;
      if (!keyterms.some((existing) => existing.toLowerCase() === form.toLowerCase())) keyterms.push(form);
    }
  }
  return keyterms;
}
