# Explanations in Kannada, Hindi or a mix (plan rule 22)

Design for Phase 7, written 2026-11-13. Nothing here is built yet. It depends on the tutor engine (Phase 5: turn briefs, the answer guard) and the learner model (Phase 3), so it's written as the language parts of those, with the interfaces they need. Facts about the voices and transcribers are in `voice-and-speech.md`, and the glossary is described in `glossary-method.md`.

> **Rule 22.** The student picks the explanation language: English, Kannada, Hindi or a mix. Key terms and notation stay in English and are glossed the first time (denominator = ಛೇದ / हर), and switchers move toward English over time. Claude works in English, then translates the explanation.

## 1. What stays English, and what doesn't

**English, always**, whatever the student picks:
- **the maths itself:** the skill graph, items, verified solutions, misconception labels, hint ladders, the CAS and the answer key;
- **key terms**, as English words, glossed in the student's language the first time;
- **notation**: digits, letters, symbols, LaTeX;
- **anything graded.** A student's typed answer is maths; their words aren't graded.

**In the student's language** only:
- the explanation they hear and read: the sentences around the terms and the notation;
- the pre-written lines the engine itself shows or says (a held-back answer's replacement line, "your turn", the hint offer);
- the prepared narrations of lessons and worked examples, translated offline.

So "Claude works in English, then translates" happens at two levels:
- **The reasoning is English by construction.** The engine hands Claude a step that is already worked out, in English: the step, its verified solution, the diagnosed misconception and the allowed hint (plan §6.4). Claude decides how to say it, and says it in the student's language.
- **Prepared text is translated after it's written.** Lessons, worked examples and hints are written in English by prep (Opus), then translated as a separate, checked prep stage (§4).

## 2. Why live turns don't use a second translation pass

A literal pipeline (Claude writes English, then a second model translates) would cost a full extra model round trip before the first word can be spoken.
- Voice turns run at about 2–3 s from key release to first audio (AGENTS.md, "Verified against the live APIs").
- A translation pass needs at least the first complete English sentence, plus the second model's time to first token. That's another 1–2 s *(estimate; measure)*.
- It would also break the sentence streaming that keeps pointing and drawing in step with the voice.

So a **live turn is one pass**:
- the turn brief tells Claude the language, the stage (§5), the key terms with their glosses, and the rules below;
- Claude writes the student-facing reply directly in that language.

Two-pass stays available as an **experiment for long typed explanations**, where latency matters less. Measure whether it explains better before using it (§9).

## 3. The language part of the turn brief

The engine sends one brief per turn (plan §6.4). Its language section is built in code, not left to the persona:

```
Language: Kannada (ಕನ್ನಡ), stage 1 of 3. [Metadata from the app; never mention it.]
- Explain in Kannada script. Keep key terms and every number and symbol in English: write "denominator", "LCM", "x²", "3/4".
- Gloss once, the first time this session: denominator (ಛೇದ), numerator (ಅಂಶ).
- Already known, no gloss: fraction, LCM.
- Careful: ಕರ್ಣ means diagonal in Kannada books; for hypotenuse say "hypotenuse (ವಿಕರ್ಣ)".
- Spoken reply: say maths the English way ("x squared", "three by four").
```

And for Hinglish at stage 2:

```
Language: Hinglish, stage 2 of 3: mostly English sentences, Hindi where it helps.
- Re-explain in Hindi (Devanagari) when they got the last answer wrong.
- Key terms in English; gloss only new ones: derivative (अवकलज).
```

How the engine fills it in (§8 has the types):
- **The terms.** Use the current skill's `key_terms` (a new graph field that lists glossary ids; see the integration list), plus any glossary term found in the step's English text.
- **Gloss or not.** Gloss a term if this student hasn't seen it this session, or if the term is marked "always gloss": the multi-meaning words, like Hindi कोटि (order, ordinate, rank) and माध्यिका (both medians), and the false friends.
- **Confidence.** Use only `high` and `medium` glossary words as glosses. A `low` word may help an explanation ("ಮಾತೃಕೆ ಎಂದರೆ…"), but the brief says it's not a book word, so Claude never presents it as "the Kannada term".
- **False friends.** Include the warning whenever such a term is in play.
- **Size.** Keep the whole language section under about 150 words. It rides on every turn.

The persona's line "Always reply in English, unless they ask for another language" changes to: "Reply in the language the brief gives; English when there's no brief." Then ask-to-switch still works in plain chats.

## 4. Prepared text: translated after it's written, and checked by code

Prep gains a **translate stage** per language the student uses. It runs after the English lesson, worked examples and hints are validated, as one more isolated Opus query with structured output, like the other prep stages. It is followed by checks in code:

1. **Notation is untouched.** Every maths span (LaTeX, digits, variables) must be identical between source and translation, compared as a multiset of tokens. A changed number is a hard failure, retried once with the diff.
2. **Key terms are present.** Every glossary term in the English must appear in English in the translation, glossed at its first use.
3. **No answer moved.** The answer guard (§6) runs over the translated text, held to the same reveal points as the English. A translated worked example may only state its final answer where the English one does.
4. **Back-translation spot check.** Haiku translates a sample back to English, and a big meaning drift is logged for review.
5. **Human review.** A per-language sample goes to the Phase 7 speaker review, with the rubric in §9.

Translations are cached next to the English, keyed by language and the source's content hash, so editing the English invalidates them.

## 5. Moving toward English

Lateral entrants study and sit exams in English (VTU), and so will board switchers going to CBSE class 11. Rule 22's "switchers move toward English" is a policy the engine applies, never a guess Claude makes:

| Stage | Sentences | Key terms | When |
|---|---|---|---|
| 0 | the student's language | English, glossed at first use per session | Catch-up track default, if they choose Kannada or Hindi |
| 1 | the student's language | English; gloss only terms not yet known | Board-switch default |
| 2 | mostly English; their language to re-explain after a wrong answer, or on request | English, no gloss once known | Lateral-entry default (the diploma was taught in English, and so is VTU) |
| 3 | English; their language only on request | English | Goal for switchers |

**When a term counts as known:** the student used it themselves (typed or spoken) at least twice, or answered three questions that use it correctly. Each glossed use is logged.

**Moving up a stage:** after 5 sessions at a stage with no "language" diagnoses (rule 6) in the last 10 items, the engine suggests the next stage. The student accepts or declines; never silently. With "Move toward English" off, it never suggests.

**Moving down, for one topic only:** a "language" diagnosis (the bare equation solved, the word problem failed; rule 6) drops that topic's explanations one stage for the rest of the session, and the word problem is re-explained in the student's language. It's a language problem, not a maths one, so the skill's mastery isn't touched.

**Storage** goes in `learner.sqlite`, owned by the learner model:
- `language_profile`: student, chosen language, stage, move-toward-English, when it last changed;
- `term_exposure`: student, term id, times glossed, times used by the student, last seen.

## 6. The answer guard after translation

The guard checks each sentence before it is spoken or shown, and holds back the final answer until the hint ladder allows it (plan rule 8, §6.4). Translation must not open a hole in it. It stays one guard, run on whatever language comes out, because of four rules:

1. **Maths stays notation.** The brief makes Claude write every number and expression in digits and notation, in every language (rule 22 already wants this). The guard pulls the maths out of the sentence and checks it with the CAS, exactly as for English. No translation is needed for that part.
2. **Number words are normalized first.** Claude may still write a number as a word, especially in a voice reply. Before the check, a small deterministic normalizer turns number words into digits, per language:
   - English, Kannada (ಸೊನ್ನೆ, ಒಂದು … ಹತ್ತು, ಇಪ್ಪತ್ತು …, ನೂರು, ಸಾವಿರ, ಲಕ್ಷ) and Hindi (शून्य, एक … सौ, हज़ार, लाख);
   - **the fraction words both languages use for everyday numbers**: Kannada ಅರ್ಧ (½), ಕಾಲು (¼), ಮುಕ್ಕಾಲು (¾), ಒಂದೂವರೆ (1½), ಎರಡೂವರೆ (2½); Hindi आधा (½), चौथाई (¼), पौना (¾), सवा (+¼), पौने (−¼), डेढ़ (1½), ढाई (2½).

   Without these, "ढाई" would leak an answer of 2.5 past a digits-only check. The table must be unit-tested, so it lives in the bridge as code.
3. **Answers that are words.** When the answer is a term or a choice ("parallel", "the median"), the guard's forbidden set includes that term's Kannada and Hindi forms and alternatives from the glossary, as well as the English.
4. **Sentence ends in Indic scripts.** Hindi ends sentences with । (danda), sometimes ॥, as well as ".". The guard's splitter and the app's TTS splitter (`ElevenLabsStreamingSpeechPlayer`'s `[.!?…]` regex) must both treat । and ॥ as sentence ends. Otherwise a Hindi sentence isn't checked or spoken until 220 characters or a newline.

When a sentence is held back, the engine puts its replacement line in the student's language. The line comes from a small pre-translated set, reviewed with the glossary, not from a live translation.

The Phase 5 audit (30–50 scripted students, including "Kannada-first") reports the leak rate **per language**, and adds cases for each path above: digits, number words, fraction words, word answers, and danda-ended sentences.

## 7. How speech-to-text and text-to-speech pick the language

**Text-to-speech** (details and model facts in `voice-and-speech.md` §4 and §6):
- **English:** `eleven_flash_v2_5` on the current multi-context socket (unchanged).
- **Hindi or Hinglish:** start on `eleven_flash_v2_5` (it speaks Hindi, so there's no new transport), and compare with `eleven_v4_turbo` on samples.
- **Kannada or Kanglish:** `eleven_v4_turbo` over the Text to Dialogue websocket. It's the only fast Kannada voice, and needs a second speech-player transport.
- **Speakable text:** before TTS, a small verbalizer turns notation into spoken English the student will recognize: "x²" → "x squared", "3/4" → "three by four", "f′(x)" → "f dash x". Notation is English (rule 22), so a Kannada sentence carries an English phrase, which is how Karnataka classrooms talk. The guard runs **before** the verbalizer, on notation, never on the spoken form.
- **`language_code`:** for a mix, try forced (`kn`, `hi`) and unset, and keep whichever sounds right on the user's samples.

**Speech-to-text:**
- Scribe is pinned to the student's language: `en`, `hi` (Hinglish too) or `kn` (Kanglish too). English words stay in Latin script either way.
- Try `scribe_v3_live` with `multilang_mode` for the mixes.
- Pass up to 50 of the current skill's English key terms as Scribe keyterms, and the same list as the on-device session's `contextualPhrases`. The transcriber is then more likely to hear "denominator" in a Kannada sentence as that word.
- The on-device SpeechTranscriber runs alongside for draft captions and offline use, in the same locale (`voice-and-speech.md` §7).
- The persona's "a misheard word whose meaning is clear is answered as meant" rule matters more in Kannada, where Scribe's error rate is higher (14% OI-WER in an independent benchmark, against 5.9% for Hindi).

## 8. Interfaces for the build

Bridge, TypeScript. Names only, to fit the tutor and learner modules when they exist:

```ts
type ExplanationLanguage = "english" | "kannada" | "hindi" | "kanglish" | "hinglish";
type EnglishStage = 0 | 1 | 2 | 3;

interface LanguageProfile {
  explanationLanguage: ExplanationLanguage;
  englishStage: EnglishStage;
  moveTowardEnglish: boolean;
}

interface GlossaryTerm {            // one entry of graph/glossary/maths-terms.yaml
  id: string;                       // "TERM.NUM.DENOMINATOR"
  english: string;
  kannada: string; kannadaTransliteration: string; kannadaAlternatives: string[];
  hindi: string; hindiTransliteration: string; hindiAlternatives: string[];
  gloss: string; notation?: string;
  confidence: { kannada: "high" | "medium" | "low"; hindi: "high" | "medium" | "low" };
  note?: string;                    // false friends and multiple meanings live here
  needsReview: boolean;
}

loadGlossary(path): GlossaryTerm[]                        // validates as graph/ does
termsForStep(skill, stepEnglishText, glossary): GlossaryTerm[]
buildLanguageBrief(profile, terms, exposures): string     // §3; pure, unit-tested
normalizeNumberWords(text, language): string              // §6 rule 2; pure, unit-tested
forbiddenAnswerForms(answer, glossary): string[]          // §6 rule 3
verbalizeNotationForSpeech(text): string                  // §7; pure, unit-tested
splitSentences(text): string[]                            // includes । and ॥
```

App, Swift:
- a Settings language section (`voice-and-speech.md` §6);
- the Text to Dialogue speech-player transport for Kannada;
- `OnDeviceSpeechTranscriber` wiring (`voice-and-speech.md` §7);
- । and ॥ in the TTS sentence splitter.

**Until speakers have reviewed it** (`needs_review`), the glossary is used only in development and the scripted-student audit, never with pilot students.

## 9. How to know it works (Phase 7 "done when", plan §10)

- **Speaker review:** per language, 30 explanations across tracks and stages, rated by a speaker on four questions:
  1. Correct maths?
  2. Natural language, the way a teacher in that medium would say it?
  3. The key terms the student's book uses?
  4. Glossed once and only once?

  Plus the glossary review in `glossary-method.md`.
- **Leak audit per language** (§6), held to the same bar as English.
- **Language-failure diagnoses** (rule 6) per student over time. Switchers should show fewer at higher stages. Nobody has measured code-mixed AI maths tutoring yet (plan rule 22), so this is part of Cognify's own contribution.
- **Latency:** time to first audio for Kannada and Hindi voice turns, against English. Kannada and Devanagari text likely costs more tokens per word than English *(to measure)*, and the Kannada voice uses a different socket.
- **Two-pass experiment:** for typed explanations only, one-pass versus English-then-translate, rated blind by a speaker. Adopt two-pass only if it's clearly better.

## 10. Open questions for the user

1. **Which language first** (plan §13 item 2): Kannada, Hindi or both? Hindi costs less (the voice works on the current socket, the Scribe error rate is lower, and NCERT terms cover class 12). Kannada fits the lateral-entry track's Karnataka students.
2. **Should the mixes be separate choices** (Kanglish, Hinglish), or a stage of Kannada and Hindi? This design has both: a mix is stage 2.
3. **Who reviews:** a Kannada-medium SSLC teacher and a Hindi-medium (NCERT) teacher, ideally. RVCE faculty for BE-level terms, which are low-confidence in Kannada by nature.
