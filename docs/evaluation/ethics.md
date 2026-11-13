# Ethics: an outline for the college application

**Start this early** (plan §9, field work): committees often meet monthly, and minors need parental consent. This is an outline to adapt to your college's own form; the section numbers below won't match it. Anything marked *(unverified)* must be checked before it goes in the application.

**Not legal advice.** The data-protection notes are a starting point for a conversation with your guide and the committee, not a reading of the law.

## 1. What the application must say

1. **Title.** "A pilot evaluation of Cognify, an AI tutor for students moving between curricula: a within-subject crossover study."
2. **Investigators.** `[Your name]`, `[programme, year]`, `[college]`; guide `[name, department]`; faculty collaborator for the tests `[name]`.
3. **Plain-language summary** (about 150 words). Students learn one maths topic with an AI tutor on a laptop and a matched topic from a textbook, a video and practice problems, in random order. Short tests before, after and two weeks later show which way they learned more. Everyone gets both ways. Taking part is voluntary and doesn't affect marks.
4. **Background and rationale.** The route problem (plan §1, §4.6), what already exists (plan §2), and why a pilot is needed: no Indian data on lateral entrants' or board switchers' maths gaps exists, and AI tutors can raise practice scores while lowering exam scores (plan §5).
5. **Objectives.** The primary and secondary outcomes (pilot-protocol.md, section 1).
6. **Methods.** Design, participants, inclusion and exclusion, sample size with the power table, recruitment, randomisation, procedures, measures, analysis (pilot-protocol.md; data-and-analysis.md).
7. **Participants and vulnerable groups.** Lateral entrants are usually adults. Board switchers (class 11) and Catch-up students (classes 8–12) are minors: parental consent plus the child's own assent, an adult present throughout, sessions at school or with the school's agreement (section 3).
8. **Risks and how they are reduced** (section 2).
9. **Benefits.** Extra, individual tutoring on syllabus topics, in both conditions; a summary of their own results if they ask for it. No payment.
10. **Consent process** (section 3) and the forms (consent-and-assent.md).
11. **Privacy, confidentiality and data management** (sections 4 and 5).
12. **Use of AI and third-party services** (section 4).
13. **Conflict of interest.** The investigator built Cognify, which creates a risk of biased evaluation. Mitigations: tests written by a faculty member before the lessons and without seeing them; blind marking with second marking; an analysis plan fixed (ideally registered) in advance; every deviation reported.
14. **Timeline,** and the date after which withdrawn data can no longer be removed (because results are aggregated).
15. **Attachments:** protocol, information sheets, consent and assent forms in each language, the tests' blueprint, the supervisor's script, the data-management plan, the school's permission letter (Catch-up track).

Ask the committee early:
- which guidelines it follows (for example the ICMR National Ethical Guidelines, 2017, which many Indian institutional committees apply to research with people *(unverified for your college)*);
- whether educational research with minors needs full review or expedited review at your college;
- how long consent forms and research data must be kept.

## 2. Risks and mitigations

| Risk | Mitigation |
|---|---|
| The AI explains something wrong and the student learns it | Prepared lessons and items carry verified solutions; answers are checked by a computer algebra system (plan §5); the supervisor notes any error and corrects it after the post-test (pilot-protocol.md, section 7) |
| Test anxiety; feeling judged | Short tests, private results, no effect on marks, the right to stop at any time; the tutor praises process and never blames ability (plan §5, rules 18–20) |
| Feeling pressured to take part | Recruitment by someone other than the students' markers where possible; at least 24 hours to decide; no penalty or reward for taking part or not |
| Time taken from study | About 3–4 hours in total, on syllabus topics, scheduled with the department or school |
| Personal data leaving the Mac | Pseudonymous codes only; nothing personal typed or shown; the services involved are named in the information sheet (section 4) |
| Voice recordings of minors | Cognify keeps no recording; audio is streamed to a transcription service (section 4). For under-18s, consider typed input only, or on-device recognition once Phase 7 adds it |
| Being alone with an adult (minors) | Door open with staff nearby, or a second adult present |
| A researcher-built tool being evaluated by its builder | Section 1, item 13 |

## 3. Consent and assent

- **Adults (18 and over):** the information sheet, at least 24 hours to decide, then written consent (consent-and-assent.md, Form 1).
- **Under 18:** the parent or guardian's written consent (Form 2) **and** the young person's own assent (Form 3). A child who says no isn't included, whatever the parent says.
- **Languages:** forms in English, Kannada and Hindi. The Kannada and Hindi texts in consent-and-assent.md are draft translations and must be checked by a native speaker (ideally back-translated) before use.
- **Voluntary, with no effect on marks:** say it in writing and aloud. The students' teachers don't learn who took part or how they did, unless the student chooses to tell them.
- **Withdrawal:** at any time, without a reason; data deleted on request until `[analysis date]`.
- **Ongoing consent:** before each session the supervisor asks "Are you still happy to take part today?"

### A note on India's DPDP Act *(unverified)*

- India's Digital Personal Data Protection Act, 2023, requires **verifiable consent from a parent or lawful guardian** before processing a child's personal data, where a child is anyone under 18. It also bars tracking, behavioural monitoring and targeted advertising directed at children *(unverified: check the Act's section on children's data)*.
- The Act's rules were reportedly notified in late 2025, with most obligations applying from about **May 2027** *(unverified)*. The Act also reportedly has a limited exemption for research and statistics, which depends on standards set in the rules *(unverified)*.
- **Follow it now regardless:** verifiable parental consent for every under-18, collected on paper with the parent's signature and a way to contact them; no use of the data for anything but this study; the data deleted when no longer needed.

## 4. Data: what is collected, where it goes, how long it stays

### What Cognify does with a session's data

| Data | Where it is processed | Where it is stored |
|---|---|---|
| What the participant says | Audio is streamed to **ElevenLabs** for speech-to-text; no recording is kept on the Mac (`AGENTS.md`, Voice Pipeline) | The text transcript, in the chat on the Mac and in Cognify's debug log |
| What the participant types or says, and the tutor's replies | Sent to **Anthropic** (Claude) through Claude Code on the investigator's subscription | The chat folder; Claude Code's transcript on the Mac |
| The tutor's spoken replies | The reply text is sent to **ElevenLabs** to be turned into speech | Not stored as audio |
| Screenshots, when the tutor looks at the screen | Sent to Anthropic | The chat folder |
| Answers, grades and the learner model | On the Mac only | `learner.sqlite`, exported pseudonymously for analysis |

**Third-party retention** *(unverified, check before applying)*: how long Anthropic and ElevenLabs keep what they receive, whether either uses it to train models, and the settings that control this. For example, check that the subscription account's model-training setting is off for the pilot, and whether ElevenLabs offers a zero-retention option for this account. Also check that supervised use of the investigator's subscription by participants is allowed under the plan's terms, and Anthropic's guidance for organisations serving minors (plan §5, rule 24), before any under-18 takes part.

**"Raw audio deleted after transcription"** (plan §10) therefore means: none is ever written on the Mac, and the transcription service's own retention is as checked above.

### Data handling plan

- **Pseudonymous codes.** Every record uses the participant code (P01…). The key sheet linking codes to names is kept apart: on paper in a locked drawer, or in an encrypted file, seen only by the investigator, and destroyed when the report is accepted (or when the college's retention period ends).
- **One pilot account on one Mac.** Run every session in a separate macOS user account made for the pilot, on a Mac with FileVault on. All the pilot's chats, transcripts and logs then stay in that account, apart from the investigator's own data, and are easy to export and delete. (`COGNIFY_CHATS_DIRECTORY`, `COGNIFY_APP_SUPPORT_DIRECTORY` and `COGNIFY_PROJECTS_DIRECTORY` can also point Cognify at a separate folder, but a separate account keeps Claude Code's own transcripts apart too.)
- **Nothing personal in the tutor.** Chats are named with the code and the topic; participants use only the study materials; the supervisor reminds them not to say their name, school or other personal details.
- **The pilot folder** (data-and-analysis.md, section 1), outside the code repository and never committed to git: marks, allocation, fidelity log and the evidence export, all pseudonymous.
- **Paper:** test scripts carry script numbers only; consent forms (which carry names) are kept separately and locked.
- **Reporting:** aggregate results only. No names, no quotes that could identify anyone, and no breakdown so small that it singles someone out (for example "the one class-9 student from `[school]`").
- **After the study:** keep the pseudonymous analysis data for `[the period your college requires]`; delete the pilot account's chats, Claude Code transcripts and logs once the report is accepted; destroy the key sheet. Record the dates.
- **If something goes wrong** (a lost Mac, a sent screenshot that showed something personal): tell the guide and the committee within `[48 hours]` and record what happened and what was done.

## 5. During the sessions

- The supervisor reads the opening words (pilot-protocol.md, section 7), which say plainly that Cognify is an AI and can make mistakes.
- An adult is present throughout; for minors, see section 2.
- A session stops if the participant is upset or asks to stop.
- The fidelity log records anything unusual, including any maths error by the tutor.
