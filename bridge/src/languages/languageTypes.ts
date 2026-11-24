// The language vocabulary of plan rule 22 (docs/languages/explanation-pipeline.md
// §8): which language a student hears explanations in, how far along the move
// toward English they are, and one glossary entry.
//
// Everything here is plain data, so a student's language profile can be saved
// as JSON (the learner model's `language_profile` table) and read back.

export const explanationLanguages = ["english", "kannada", "hindi", "kannada-english", "hindi-english"] as const;
/**
 * The language the student picked for explanations (rule 22). The same five
 * values as the tutor engine's `ExplanationLanguage` (tutor/tutorTypes.ts), so
 * a turn's language passes straight through; a test keeps the two lists equal.
 * The mixes are what the design and Settings call Kanglish and Hinglish.
 */
export type ExplanationLanguage = (typeof explanationLanguages)[number];

/** The two Indian languages a gloss can be in. */
export type IndicLanguage = "kannada" | "hindi";

export const englishStages = [0, 1, 2, 3] as const;
/**
 * How far a student has moved toward English (explanation-pipeline.md §5):
 * 0 their language, every key term glossed once per session;
 * 1 their language, only terms not yet known glossed;
 * 2 mostly English, their language to re-explain after a wrong answer or on request;
 * 3 English, their language only on request.
 */
export type EnglishStage = (typeof englishStages)[number];

export interface LanguageProfile {
  explanationLanguage: ExplanationLanguage;
  englishStage: EnglishStage;
  /** "Move toward English" in Settings: the engine may suggest the next stage. Never moves silently. */
  moveTowardEnglish: boolean;
  /** ISO time of the last change (language, stage or the toggle). */
  changedAt?: string;
  /**
   * ISO time the student last said "Not now" to a suggested English stage.
   * The next suggestion counts sessions from the later of this and
   * `changedAt`, so a declined offer waits another five sessions.
   */
  stageOfferDeclinedAt?: string;
}

export type GlossaryConfidence = "high" | "medium" | "low";

/** One entry of graph/glossary/maths-terms.yaml, camelCased (glossary.ts reads and checks it). */
export interface GlossaryTerm {
  /** "TERM.NUM.DENOMINATOR" */
  id: string;
  /** "number", "coordinate-geometry"… */
  strand: string;
  /** As written in the file: "denominator", "LCM (lowest common multiple)", "median (of a triangle)". */
  english: string;
  /**
   * How the English appears in a sentence, derived from `english`: the term
   * without its bracket first ("LCM", "median"), then a bracketed abbreviation
   * or synonym ("lowest common multiple", "power") and the bracket read as a
   * phrase ("median of a triangle"). The first is what the brief writes.
   */
  englishForms: string[];
  kannada: string;
  kannadaTransliteration: string;
  kannadaAlternatives: string[];
  hindi: string;
  hindiTransliteration: string;
  hindiAlternatives: string[];
  /** One line of our own plain English. */
  gloss: string;
  /** LaTeX. */
  notation?: string;
  confidence: Record<IndicLanguage, GlossaryConfidence>;
  /** Source keys from the file's `sources` map, per language. */
  sources: Record<IndicLanguage, string[]>;
  /** False friends and multiple meanings live here. */
  note?: string;
  /**
   * Gloss with the English every time, not just the first (glossary-method.md,
   * "One word, several meanings"; false friends). From the file's
   * `always_gloss` list when an entry has one, otherwise read from `note`.
   */
  alwaysGloss: Record<IndicLanguage, boolean>;
  /**
   * Words in the other language's books that look like this term's word but
   * mean something else (glossary-method.md: Kannada ಕರ್ಣ is diagonal, Hindi
   * कर्ण is hypotenuse). Found by the loader for entries whose note starts
   * "False friend", by comparing transliterations across the two languages.
   */
  falseFriends?: FalseFriend[];
  /** Who has checked each language so far (the file's `reviewed`). */
  reviewed: Partial<Record<IndicLanguage, string>>;
  /** True until a speaker of both languages has checked the entry. */
  needsReview: boolean;
  /** Where the entry starts in the file, for messages. */
  line?: number;
}

export interface FalseFriend {
  /** The language whose book uses `word` for something else. */
  language: IndicLanguage;
  /** ವಿಕರ್ಣ */
  word: string;
  /** What `word` means in that language's books, in English: "hypotenuse". */
  meaning: string;
}

export function isExplanationLanguage(value: unknown): value is ExplanationLanguage {
  return typeof value === "string" && (explanationLanguages as readonly string[]).includes(value);
}

export function isEnglishStage(value: unknown): value is EnglishStage {
  return typeof value === "number" && (englishStages as readonly number[]).includes(value);
}

/** The words people use for each choice, in English and in the language itself. */
const languageAliases: Readonly<Record<string, ExplanationLanguage>> = Object.freeze({
  english: "english",
  en: "english",
  kannada: "kannada",
  kn: "kannada",
  "ಕನ್ನಡ": "kannada",
  hindi: "hindi",
  hi: "hindi",
  "हिन्दी": "hindi",
  "हिंदी": "hindi",
  "kannada-english": "kannada-english",
  kanglish: "kannada-english",
  "hindi-english": "hindi-english",
  hinglish: "hindi-english",
});

/** "Kanglish", "ಕನ್ನಡ", "hindi-english"… → the language, or undefined. */
export function parseExplanationLanguage(text: string): ExplanationLanguage | undefined {
  const key = text.normalize("NFC").trim().toLowerCase().replace(/[\s_]+/g, "-");
  return languageAliases[key];
}

/** The Indian language a choice glosses in: Kannada for Kannada and Kanglish, Hindi for Hindi and Hinglish, none for English. */
export function indicLanguageOf(language: ExplanationLanguage): IndicLanguage | null {
  if (language === "kannada" || language === "kannada-english") return "kannada";
  if (language === "hindi" || language === "hindi-english") return "hindi";
  return null;
}

export function isMixedLanguage(language: ExplanationLanguage): boolean {
  return language === "kannada-english" || language === "hindi-english";
}

/** How the brief names each language (stable wording: prompt caching). */
export const languageDisplayNames: Readonly<Record<ExplanationLanguage, string>> = Object.freeze({
  english: "English",
  kannada: "Kannada (ಕನ್ನಡ)",
  hindi: "Hindi (हिन्दी)",
  "kannada-english": "Kanglish (Kannada-English mix)",
  "hindi-english": "Hinglish (Hindi-English mix)",
});

/** The script each Indian language is written in, as the brief names it. */
export const scriptNames: Readonly<Record<IndicLanguage, string>> = Object.freeze({
  kannada: "Kannada script",
  hindi: "Devanagari",
});

export const indicLanguageNames: Readonly<Record<IndicLanguage, string>> = Object.freeze({
  kannada: "Kannada",
  hindi: "Hindi",
});

/**
 * Reads a saved profile back (the learner model's `language_profile` row, or
 * JSON). Anything unusable gives English, the default, rather than failing.
 */
export function parseLanguageProfile(value: unknown): LanguageProfile {
  const raw = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const explanationLanguage = isExplanationLanguage(raw.explanationLanguage) ? raw.explanationLanguage : "english";
  const profile: LanguageProfile = {
    explanationLanguage,
    englishStage: isEnglishStage(raw.englishStage) ? raw.englishStage : explanationLanguage === "english" ? 3 : 0,
    moveTowardEnglish: raw.moveTowardEnglish === true,
  };
  if (typeof raw.changedAt === "string" && raw.changedAt) profile.changedAt = raw.changedAt;
  if (typeof raw.stageOfferDeclinedAt === "string" && raw.stageOfferDeclinedAt && Number.isFinite(Date.parse(raw.stageOfferDeclinedAt))) {
    profile.stageOfferDeclinedAt = raw.stageOfferDeclinedAt;
  }
  return profile;
}

// MARK: Stages

/** The three tracks (graph `RouteTrack`), repeated here so this module doesn't depend on the graph's types. */
export type LearnerTrack = "lateral" | "board-switch" | "catch-up";

/**
 * A new student's profile (explanation-pipeline.md §5, voice-and-speech.md §6):
 * catch-up starts at stage 0, board-switch at 1, lateral entry at 2 (the
 * diploma was taught in English, and so is VTU). "Move toward English" starts
 * on for lateral entry and board switch, whose exams and books are in English.
 */
export function defaultLanguageProfile(explanationLanguage: ExplanationLanguage, track: LearnerTrack, changedAt?: string): LanguageProfile {
  const startingStage: Record<LearnerTrack, EnglishStage> = { "catch-up": 0, "board-switch": 1, lateral: 2 };
  const profile: LanguageProfile = {
    explanationLanguage,
    englishStage: explanationLanguage === "english" ? 3 : startingStage[track],
    moveTowardEnglish: track !== "catch-up",
  };
  if (changedAt) profile.changedAt = changedAt;
  return profile;
}

/**
 * The stage this turn is explained at. A mix is at least stage 2 (mostly
 * English, by definition). A "language" diagnosis on this topic this session
 * (rule 6: the bare equation solved, the word problem failed) drops it one
 * stage for the rest of the session, without touching mastery.
 */
export function effectiveEnglishStage(profile: LanguageProfile, options: { languageDiagnosisThisTopic?: boolean } = {}): EnglishStage {
  if (profile.explanationLanguage === "english") return 3;
  let stage: number = profile.englishStage;
  if (isMixedLanguage(profile.explanationLanguage)) stage = Math.max(stage, 2);
  if (options.languageDiagnosisThisTopic) stage = Math.max(0, stage - 1);
  return stage as EnglishStage;
}

export interface StageHistory {
  /** Sessions finished at the current stage. */
  sessionsAtStage: number;
  /** The diagnosis of each of the most recent items, newest last (an ErrorClass, or null when it was right). */
  recentItemDiagnoses: readonly (string | null)[];
}

/** Sessions at a stage before the next is suggested, and the items checked for "language" diagnoses (§5). */
export const sessionsBeforeSuggestingNextStage = 5;
export const itemsCheckedForLanguageDiagnoses = 10;

/**
 * The stage to offer next, or null. Offered only with "Move toward English"
 * on, after 5 sessions at this stage with no "language" diagnosis in the last
 * 10 items. The student accepts or declines; the engine never moves silently.
 *
 * It's one past the stage the student is actually taught at
 * (`effectiveEnglishStage`), not the stored one: a mix (Kanglish, Hinglish)
 * is taught at 2 or more whatever is stored, so a board-switch student saved
 * at 1 on a mix is offered 3, never the 2 they already have.
 */
export function nextStageSuggestion(profile: LanguageProfile, history: StageHistory): EnglishStage | null {
  if (profile.explanationLanguage === "english" || !profile.moveTowardEnglish) return null;
  const taughtAt = effectiveEnglishStage(profile);
  if (taughtAt >= 3) return null;
  if (history.sessionsAtStage < sessionsBeforeSuggestingNextStage) return null;
  const recent = history.recentItemDiagnoses.slice(-itemsCheckedForLanguageDiagnoses);
  if (recent.length < itemsCheckedForLanguageDiagnoses) return null;
  if (recent.includes("language")) return null;
  return (taughtAt + 1) as EnglishStage;
}

/**
 * Since when the next-stage offer counts sessions: the later of the
 * profile's last change and the last declined offer (milliseconds; -∞ when
 * neither is known).
 */
export function stageSuggestionCountsFrom(profile: LanguageProfile): number {
  const times = [profile.changedAt, profile.stageOfferDeclinedAt].map((time) => (time ? Date.parse(time) : Number.NaN)).filter((time) => Number.isFinite(time));
  return times.length > 0 ? Math.max(...times) : Number.NEGATIVE_INFINITY;
}

/** The profile after the student accepted a stage (or chose one in Settings). */
export function withEnglishStage(profile: LanguageProfile, englishStage: EnglishStage, changedAt: string): LanguageProfile {
  return { ...profile, englishStage, changedAt };
}
