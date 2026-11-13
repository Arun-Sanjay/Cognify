# Pilot protocol: a within-subject crossover

**Status:** draft for discussion with `[guide's name]`. Version `[1]`, `[date]`. Once agreed, freeze it (and ideally pre-register the analysis plan, for example on OSF Registries) before the first session, and record any later change with its date and reason.

## 1. The question

For the same student, does a session with Cognify teach a topic better than the same time spent learning a matched topic the usual way?

- **Primary outcome:** the gain from pre-test to post-test on each topic, in percentage points.
- **Primary comparison:** within each participant, Cognify's gain minus the usual way's gain. Reported as the mean difference and Cohen's dz, each with a 95% confidence interval.
- **Secondary:** the delayed post-test 1–2 weeks later (retention), Hake's normalized gain (for comparison with physics-education studies), and the learner model's prediction accuracy (data-and-analysis.md).

Call it a **pilot** throughout. With 20–30 students it can detect only fairly large effects (section 12), so the report leans on confidence intervals, not on p-values.

## 2. Design at a glance

| | |
|---|---|
| Design | Two-period, two-sequence crossover within each track: every participant has both conditions, one per topic |
| Conditions | **Cognify** (a supervised session on the study Mac) and **the usual way** (guided self-study with standard resources, section 7) |
| Topics | Two matched topics per track (section 3) |
| Sequences | Cognify first, or the usual way first, by random allocation in blocks of 4 (section 5) |
| Session | 15-minute pre-test → 40 minutes of learning → 5-minute break → 15-minute post-test (80 minutes) |
| Delayed test | 14 days (±2) after each session |
| Participants | 20–30 across the tracks you run; lateral entrants first (plan §2) |
| Blinding | The marker doesn't know which condition a script came from; participants and supervisors can't be blinded |

**Why a crossover:** each student is their own control. When a student's results on the two topics are moderately correlated (r ≈ 0.5), that needs about a quarter of the students a two-group comparison would for the same precision (34 instead of 128 for an effect of 0.5 SD). And every student gets the tutor, which also makes the ethics easier (plan §10). The price is that order and topic can bias the comparison; the design balances them and the analysis checks them (section 11).

## 3. Topics: two matched per track

Each pair must be:
- **the same size**: each teachable in one 40-minute session and testable in 10–15 questions;
- **about as hard** as each other, in the faculty member's judgement;
- **independent**: learning one mustn't teach the other, or the second topic would carry over the first's condition;
- **not yet taught** to these students in class (or taught to the same extent), and not about to be taught during the pilot.

| Track | Topic A | Topic B | Watch out for |
|---|---|---|---|
| Diploma → Engineering (lateral entry) | **Partial fractions**: splitting a proper rational function with distinct linear, repeated linear and irreducible quadratic factors, and integrating the pieces | **Integration by parts**: choosing u and dv, repeated use, the "comes back to itself" case | Keep the integrals in the partial-fractions topic to standard forms (logarithm, arctangent), so it never needs integration by parts. Confirm with the guide which course (Additional Mathematics I or II, or the RVCE bridge course) covers each in the current scheme *(not checked)*. |
| Catch-up, classes 8–10 | **Fractions**: equivalent fractions, adding and subtracting unlike fractions, multiplying and dividing, a fraction of a quantity | **Linear equations in one variable**: transposing, brackets, variables on both sides, word problems | Equations with fractional coefficients use fraction skills. Either keep fractions out of the linear-equations test entirely, or fix the order: fractions in period 1 for everyone (section 5). |
| Board switch, class 11 (if run) | **Arithmetic and geometric progressions** | **Straight lines**: slope, the forms of a line's equation, parallel and perpendicular lines | A suggestion only; check the pair against the CBSE 2026-27 class 11 syllabus with a teacher. |

Agree the exact list of subtopics with the faculty member writing the tests, and write it into this table, because the tests, the Cognify lesson and the usual-way resources must all cover exactly that list.

## 4. Who takes part

- **Inclusion:** a student on the track (for lateral entry: admitted to the 3rd semester through DCET or the equivalent), who has given consent (and, under 18, whose parent has consented and who has assented), and who can attend both sessions and the delayed tests.
- **Exclusion:** already taught either topic in class this term; or a pre-test score of `[90]`% or more on both topics in the screening (report how many were excluded this way).
- **Recruitment:** an announcement and an information session, by someone other than a teacher who marks these students' coursework where possible, so nobody feels they must take part. No inducement beyond the tutoring itself `[and refreshments]`.
- **Numbers:** aim for `[24]` lateral entrants (section 12). For the Catch-up track, `[n]` students from `[school]`.
- **Withdrawal:** anyone can stop at any time without giving a reason; their data is deleted on request until the analysis is run (ethics.md).

## 5. Randomisation and counterbalancing

- **Sequence (which condition comes first)** is allocated at random, per track, in permuted blocks of 4: every 4 enrolments are 2 Cognify-first and 2 usual-first, in a random order. Generate the list **before anyone enrols**, with a seed you write down here, and reveal each participant's sequence only when they enrol:

  ```bash
  cd bridge && npm run build   # once; or use a private build (data-and-analysis.md)
  node dist/src/evaluation/evaluationCli.js allocate --count 24 --track lateral-entry --seed [seed] --out [pilot folder]/allocation-lateral-entry.csv
  ```

  Seed used: `[seed]`, on `[date]`, by `[name]`. Participants get codes P01, P02… in the order they enrol; the code's row in the allocation file is their sequence. Don't skip a row or re-run with another seed.
- **Topic order** is fixed by track: topic A in period 1, topic B in period 2, for everyone. This keeps the timetable simple and follows the syllabus order. With fixed topic order the "period effect" and the "topic effect" are the same thing, which is fine: the analysis removes them both from the Cognify effect (section 11). If both orders are natural for a pair, you may counterbalance topic order as well (four sequences); the analysis tool handles that too and then checks the topic effect separately.
- **Test forms:** each topic has parallel forms A and B (and C, if the faculty member can write a third; tests-guide.md). Alternate the form order by enrolment within each sequence: the first Cognify-first participant gets A as pre-test and B as post-test, the second gets B then A, and so on; the same for the usual-first sequence. Record each participant's form order in the key sheet. The delayed test uses form C if there is one, otherwise the pre-test form (participants never see the pre-test's answers).

## 6. Timeline

| When | What | Who | Time |
|---|---|---|---|
| Week 0 | Information session; information sheets and consent forms handed out | You, `[guide]` | 30 min |
| Week 0, at least 24 h later | Consent collected; codes assigned in enrolment order; key sheet filled | You | 10 min each |
| Week 0 | **Familiarisation** for everyone: a 10-minute Cognify session on an unrelated topic (say, a short arithmetic review), the mic test, how to type maths. So that period 1's Cognify group isn't learning the app and the topic at once. | You | 15 min each |
| Week 0 (optional) | The placement test (lateral entry), which gives the held-out AUROC (data-and-analysis.md) and the "where foundations break" data (plan §4.6) | You | 25 min |
| Session 1 (week 1) | Topic A: pre-test → 40 min in the allocated condition → break → post-test | Supervisors | 80 min |
| Session 2 (3–7 days later) | Topic B, the other condition, same format | Supervisors | 80 min |
| 14 ± 2 days after session 1 | Delayed test on topic A (can open a later meeting) | Supervisor | 15 min |
| 14 ± 2 days after session 2 | Delayed test on topic B | Supervisor | 15 min |
| After all tests | Blind marking; second marking of 20%; marks entered; analysis | Marker(s), you | |

If separate delayed sittings are impossible, one combined sitting about 14 days after session 2 is acceptable: topic A's delay is then about a week longer, but each condition sits in each period equally often, so it balances out. Note it as a deviation.

**Between sessions** participants are asked not to study either topic on their own until their delayed tests are done. A one-line question on every post-test and delayed-test cover sheet records whether they did ("Have you studied this topic outside the sessions since the last test? yes / no").

**The study Mac is one machine,** so only one participant uses Cognify at a time. Schedule in pairs: in each 80-minute slot, one participant has Cognify in one room while another has the usual way in another, each with a supervisor. 24 participants × 2 sessions is 24 slots, about 32 hours of supervision; plan the weeks with that in mind.

## 7. The two conditions

Both conditions get **the same 40 minutes, the same list of subtopics and the same practice problems** (6–8, written by the faculty member with the tests, different from every test question). Only the way of learning differs.

### Cognify

- On the study Mac, signed in to the pilot account (ethics.md), with the topic's prepared lesson (Cognify's prep, checked beforehand by you and the faculty member) and the practice problems as practice cards.
- The participant talks or types; explanations in English, Kannada or Hindi as they choose (if Phase 7 is ready), key terms in English.
- The last practice problem is done with help switched off, as Cognify always does (plan §5, rule 12).
- **Frozen version:** record the git commit, the model (Sonnet 5.5 for live turns) and the settings. Don't change the app between the first and the last session. A fix that must go in mid-pilot is a deviation: record which sessions came before and after it.

### The usual way

What a student normally does to learn a topic on their own, made the same for everyone:
- their prescribed textbook's section on the topic (their own copy; the protocol lists only the page references `[book, pages]`, never copies);
- one video chosen beforehand by the faculty member, the same for everyone `[title, link, start–end time]`;
- the same practice problems on paper, with final answers at the back;
- pen, paper and `[a calculator, if the tests allow one]`.

No AI tools, no web search beyond the chosen video, phones away. This is guided self-study, not a lecture: the comparison is "Cognify or the usual resources, for a student working on their own". It is not "Cognify or a teacher"; say so in the report's limitations.

### The supervisor, in both conditions

- Is in the room the whole time (for minors, see section 8), sets up, keeps time, and fills in the fidelity log (section 9).
- **Answers no maths questions** in either condition; helps only with the equipment, the room and wellbeing. If a participant asks: "I can't help with the maths today; try `[Cognify | the book or the video]`."
- If Cognify says something mathematically wrong, the supervisor doesn't interrupt: they note the time and what was said, and after the post-test they tell the participant the correct version. This keeps the measurement clean and still repairs any harm before the participant leaves.

Opening words (read the same way every time): "This is a study of two ways of learning a topic. Today you'll learn `[topic]` `[with Cognify, an AI tutor | from the book, a video and practice problems]` for 40 minutes, then do a short test. `[Cognify is an AI. It can make mistakes, and you can ask it to explain again as often as you like.]` Nothing here counts towards your marks, and you can stop at any time."

## 8. Supervision and safeguarding

- An adult supervisor is present throughout every session and every test.
- **Under-18s:** never alone with one adult behind a closed door. Either the door stays open with staff nearby, or a second adult (a teacher or the parent) is present. Sessions with school students happen at the school, in school hours or with the school's agreement.
- **Stop a session** if the participant is distressed or asks to stop, or if a technical problem lasts more than 10 minutes. Record it; offer to reschedule the whole topic, not to continue later.
- Nothing personal goes into Cognify: the chat is named with the participant code and topic only ("P07 partial fractions"), and the screen shows only the study materials.

## 9. Fidelity

Fill in one log per session (paper or a spreadsheet, kept in the pilot folder):

| Field | Example |
|---|---|
| Participant code, track, topic, condition, period | P07, lateral entry, partial fractions, Cognify, 1 |
| Date, supervisor | `[date]`, `[initials]` |
| Learning started and ended (clock time); minutes on task | 10:12–10:52; 40 |
| Practice problems attempted / correct | 7 / 5 |
| Cognify: commit, model, input (voice/typed), explanation language | `abc1234`, Sonnet 5.5, voice, English |
| Usual way: resources used (book, video, practice) | book + video, all practice |
| Supervisor interventions (what, when) | none |
| Technical problems, minutes lost | mic dropped once, 1 min |
| Maths errors noticed in the tutoring (Cognify) | none |
| Other deviations | none |

In the report, give: how many sessions ran as planned, the mean minutes on task in each condition (they should be equal), every deviation, and how often Cognify made a maths error that the supervisor noticed. Cognify's own records (the chat, the evidence log) back the log up.

## 10. Measures

- **Tests:** a pre-test, a post-test and a delayed post-test per topic, parallel forms, 10–15 questions each, with near, transfer and prerequisite questions, written before the sessions by a faculty member and marked blind (tests-guide.md).
- **Optional, after each session:** three questions on a 5-point scale (I enjoyed it; I understood the topic; I'd use it again) and one free-text line. Report them separately, and never as evidence of learning: in Bastani et al.'s trial, students felt they learned more with the tool that hurt their exam scores (plan §5, rule 23).
- **Cognify's evidence log:** exported after the pilot for the learner-model analysis (data-and-analysis.md).

## 11. Analysis (summary)

Full plan in [data-and-analysis.md](data-and-analysis.md). In short:
1. Scores become percentages of each test's maximum.
2. **Primary:** each participant's gain with Cognify minus their gain the usual way. Mean difference with a 95% CI (paired t), Cohen's dz with an exact 95% CI, and the Wilcoxon signed-rank test as a check that doesn't assume normal differences.
3. **Crossover checks** (Hills & Armitage): the period-adjusted Cognify effect (it stays fair when the sequences end up unequal or one period is easier), the period effect, and a carryover check. With fixed topic order, the period effect includes the topic difference.
4. **Secondary:** the delayed test, Hake's ⟨g⟩ per condition, and each track on its own (descriptive below 10 participants).
5. Everyone with both conditions is analysed as allocated, including anyone with a short or interrupted session (report how many). Anyone with only one condition appears in the per-condition table but not in the paired comparison.

## 12. How many participants

The exact minimum detectable effect for the paired t test (two-sided α = 0.05, 80% power), from `evaluationCli power`:

| Participants (pairs) | Minimum detectable dz | Normal approximation | Power at dz 0.5 |
| ---: | ---: | ---: | ---: |
| 10 | 1.00 | 0.89 | 0.29 |
| 12 | 0.89 | 0.81 | 0.35 |
| 16 | 0.75 | 0.70 | 0.46 |
| 20 | 0.66 | 0.63 | 0.56 |
| 24 | 0.60 | 0.57 | 0.65 |
| 30 | 0.53 | 0.51 | 0.75 |
| 40 | 0.45 | 0.44 | 0.87 |

So 20 participants detect dz ≈ 0.66 and 30 detect dz ≈ 0.53 (the plan's §10 says 0.67 for 20; the exact figure is 0.66). For scale, Kestin et al.'s structured AI tutor beat active learning by 0.63 SD (plan §5). Aim for 24 or more lateral entrants, and allow for about 10% dropping out before the second session.

## 13. Before the first session

- [ ] Ethics approval received (reference `[number]`); consent forms checked by a native speaker in each language used.
- [ ] Topics and subtopic lists agreed with the faculty member; tests, marking schemes and practice problems written and checked (tests-guide.md).
- [ ] Usual-way resources fixed: page references, the video and its time range.
- [ ] Cognify lessons prepared for both topics in every track, checked by you and the faculty member, the practice problems loaded; a full dry run of both conditions with someone outside the study.
- [ ] Cognify version frozen: commit `[hash]`, model, settings.
- [ ] Pilot account and pilot folder set up (ethics.md, "Data handling").
- [ ] Allocation generated with the recorded seed and kept closed.
- [ ] Rooms, supervisors and slots booked; fidelity logs printed.
- [ ] The analysis plan in data-and-analysis.md agreed, and ideally registered.
