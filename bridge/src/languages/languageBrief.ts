// The language part of the tutor's turn brief (explanation-pipeline.md §3),
// built in code rather than left to the persona: which language and stage,
// what stays English, which key terms to gloss this turn (once per session),
// which are known, which Kannada words are only for explaining, the false
// friends in play, and how to say maths aloud.
//
// The wording is fixed and the lines come in a fixed order, as in the rest of
// the turn brief (tutor/turnBrief.ts), so consecutive briefs differ only where
// the state does. It rides on every turn, so it stays under about 150 words:
// each list is capped.
//
// It says the language is the student's own choice (they picked it in
// Settings), which is what lets the persona's "Always reply in English,
// unless they ask for another language" yield to it in any chat.
//
// Example (Kannada, stage 1, a voice turn):
//   Language: Kannada (ಕನ್ನಡ), chosen by the student in Settings, stage 1 of 3.
//   - Explain in Kannada script. Keep key terms and every number and symbol in English: write "denominator", "LCM", "x²", "3/4".
//   - Gloss once this session: denominator (ಛೇದ), numerator (ಅಂಶ).
//   - Already glossed or known, no gloss: fraction, LCM.
//   - Careful: ಕರ್ಣ means diagonal in Kannada books; for hypotenuse say "hypotenuse (ವಿಕರ್ಣ)".
//   - Spoken reply: say maths the English way ("x squared", "three by four").

import {
  effectiveEnglishStage,
  indicLanguageNames,
  indicLanguageOf,
  languageDisplayNames,
  scriptNames,
  type EnglishStage,
  type ExplanationLanguage,
  type GlossaryTerm,
  type IndicLanguage,
  type LanguageProfile,
} from "./languageTypes.js";
import { exposureOf, isTermKnown, type TermExposureLedger } from "./termExposure.js";

export interface LanguageBriefContext {
  /** The tutor session this turn is in: a term is glossed once per session. */
  sessionId: string;
  /** A voice turn adds the line on saying maths aloud. */
  inputMode?: "voice" | "typed";
  /** Their last answer was wrong: at stage 2 the explanation switches to their language. */
  lastAnswerWrong?: boolean;
  /** A "language" diagnosis on this topic this session (rule 6): one stage lower, and the word problem re-explained. */
  languageDiagnosisThisTopic?: boolean;
  /** Outside a tutor brief (a plain chat with a language set): say it's metadata. */
  standalone?: boolean;
}

export interface LanguageBriefPlan {
  /** The brief's language section. */
  text: string;
  language: ExplanationLanguage;
  /** The stage this turn is explained at (after the mix floor and a language diagnosis). */
  stage: EnglishStage;
  /** Terms the reply should gloss this turn (book words, including the always-gloss ones). */
  glossTermIds: string[];
  /** Low-confidence terms whose Kannada or Hindi word may help explain, never as "the" term. */
  explainingWordTermIds: string[];
  /** Terms named as needing no gloss. */
  knownTermIds: string[];
}

/** Per-list caps that keep the section under about 150 words. */
export const languageBriefLimits = Object.freeze({ glossed: 5, alwaysGlossed: 3, known: 6, explainingWords: 3, falseFriends: 2 });

const metadataNote = "[Metadata from the app; never mention it.]";

/** The language section for this turn (§3). Pure. */
export function buildLanguageBrief(profile: LanguageProfile, terms: readonly GlossaryTerm[], exposures: TermExposureLedger, context: LanguageBriefContext): string {
  return planLanguageBrief(profile, terms, exposures, context).text;
}

/** The section and what it asked for, so the tutor can check the reply against it (termExposure.ts `glossesGivenInReply`). */
export function planLanguageBrief(profile: LanguageProfile, terms: readonly GlossaryTerm[], exposures: TermExposureLedger, context: LanguageBriefContext): LanguageBriefPlan {
  const language = profile.explanationLanguage;
  const indic = indicLanguageOf(language);
  const stage = effectiveEnglishStage(profile, { languageDiagnosisThisTopic: context.languageDiagnosisThisTopic });
  const plan: LanguageBriefPlan = { text: "", language, stage, glossTermIds: [], explainingWordTermIds: [], knownTermIds: [] };
  if (!indic) {
    plan.text = `Language: English.${context.standalone ? ` ${metadataNote}` : ""}`;
    return plan;
  }

  const uniqueTerms = terms.filter((term, position) => terms.findIndex((other) => other.id === term.id) === position);
  const groups = stage === 3 ? emptyGroups() : groupTerms(uniqueTerms, indic, stage, exposures, context.sessionId);
  const languageName = indicLanguageNames[indic];
  const script = scriptNames[indic];
  const lines: string[] = [];

  lines.push(`Language: ${languageDisplayNames[language]}, chosen by the student in Settings, stage ${stage} of 3${stageSummary(stage, languageName)}.${context.standalone ? ` ${metadataNote}` : ""}`);
  const examples = [...uniqueTerms.slice(0, 2).map((term) => `"${term.englishForms[0]}"`), `"x²"`, `"3/4"`].join(", ");
  if (stage <= 1) {
    lines.push(`- Explain in ${script}. Keep key terms and every number and symbol in English: write ${examples}.`);
  } else if (stage === 2) {
    lines.push(
      context.lastAnswerWrong
        ? `- Their last answer was wrong: re-explain it in ${languageName} (${script}), keeping key terms, numbers and symbols in English.`
        : `- Use ${languageName} (${script}) only to re-explain after a wrong answer, or when they ask. Key terms, numbers and symbols stay in English.`,
    );
  }

  if (groups.glossed.length > 0) {
    const listed = groups.glossed.slice(0, languageBriefLimits.glossed);
    lines.push(`- ${stage <= 1 ? "Gloss once this session" : "Key terms in English; gloss only new ones"}: ${listed.map((term) => glossed(term, indic)).join(", ")}.`);
    plan.glossTermIds.push(...listed.map((term) => term.id));
  }
  if (groups.alwaysGlossed.length > 0) {
    const listed = groups.alwaysGlossed.slice(0, languageBriefLimits.alwaysGlossed);
    lines.push(`- Gloss every time, as the ${languageName} word is easily confused: ${listed.map((term) => glossed(term, indic)).join(", ")}.`);
    plan.glossTermIds.push(...listed.map((term) => term.id));
  }
  if (groups.explainingWords.length > 0) {
    const listed = groups.explainingWords.slice(0, languageBriefLimits.explainingWords);
    lines.push(`- Not book words, so explain with them if it helps, never as "the ${languageName} term": ${listed.map((term) => glossed(term, indic)).join(", ")}.`);
    plan.explainingWordTermIds.push(...listed.map((term) => term.id));
  }
  if (groups.known.length > 0) {
    const listed = groups.known.slice(0, languageBriefLimits.known);
    lines.push(`- Already glossed or known, no gloss: ${listed.map((term) => term.englishForms[0]).join(", ")}.`);
    plan.knownTermIds.push(...listed.map((term) => term.id));
  }
  if (stage <= 2) {
    // A pair in play together (hypotenuse and diagonal) needs one warning: it already names both words.
    const named = new Set<string>();
    const warnings = uniqueTerms
      .flatMap((term) => (term.falseFriends ?? []).filter((friend) => friend.language === indic).map((friend) => ({ term, friend })))
      .filter(({ term, friend }) => {
        if (named.has(indic === "kannada" ? term.kannada : term.hindi)) return false;
        named.add(friend.word);
        return true;
      })
      .slice(0, languageBriefLimits.falseFriends);
    for (const { term, friend } of warnings) {
      lines.push(`- Careful: ${friend.word} means ${friend.meaning} in ${languageName} books; for ${term.englishForms[0]} say "${glossed(term, indic)}".`);
    }
  }
  if (context.languageDiagnosisThisTopic) {
    lines.push(`- They solved the bare equation but not the word problem: re-explain the problem's words in ${languageName}.`);
  }
  if (profile.moveTowardEnglish && stage < 3 && uniqueTerms.length > 0) {
    lines.push("- They're moving toward English: after a gloss, use the English term on its own.");
  }
  if (context.inputMode === "voice" && stage < 3) {
    lines.push(`- Spoken reply: say maths the English way ("x squared", "three by four").`);
  }
  plan.text = lines.join("\n");
  return plan;
}

function stageSummary(stage: EnglishStage, languageName: string): string {
  if (stage === 2) return `: mostly English sentences, ${languageName} where it helps`;
  if (stage === 3) return `: English; ${languageName} only if they ask`;
  return "";
}

function glossed(term: GlossaryTerm, language: IndicLanguage): string {
  return `${term.englishForms[0]} (${language === "kannada" ? term.kannada : term.hindi})`;
}

interface TermGroups {
  glossed: GlossaryTerm[];
  alwaysGlossed: GlossaryTerm[];
  explainingWords: GlossaryTerm[];
  known: GlossaryTerm[];
}

function emptyGroups(): TermGroups {
  return { glossed: [], alwaysGlossed: [], explainingWords: [], known: [] };
}

/**
 * Sorts the step's terms (§3 "Gloss or not", §5's table):
 * - known (used twice, or three right answers) needs no gloss from stage 1 up;
 * - a word with other meanings, or a false friend, is glossed every turn;
 * - otherwise a term is glossed once per session, then listed as glossed;
 * - a low-confidence word is offered for explaining, never as the book term.
 * At stage 0 every term is glossed once per session, known or not.
 */
function groupTerms(terms: readonly GlossaryTerm[], language: IndicLanguage, stage: EnglishStage, exposures: TermExposureLedger, sessionId: string): TermGroups {
  const groups = emptyGroups();
  for (const term of terms) {
    const exposure = exposureOf(exposures, term.id);
    const isLow = term.confidence[language] === "low";
    if (stage >= 1 && isTermKnown(exposure)) groups.known.push(term);
    else if (term.alwaysGloss[language] && !isLow) groups.alwaysGlossed.push(term);
    else if (exposure.lastGlossedSessionId === sessionId) groups.known.push(term);
    else if (isLow) groups.explainingWords.push(term);
    else groups.glossed.push(term);
  }
  return groups;
}
