# Course report template

The skeleton of the final report. Each section says what goes in it and where the material comes from. Placeholders look like `{{FILL: …}}`; the ones marked `{{FROM docs/simulation/ …}}` and `{{FROM evaluationCli …}}` are filled in by later steps from those outputs, so their wording can stay as it is until then. Keep the honesty of plan §2: evaluators can check the prior art in minutes.

---

# Cognify: a route-aware prerequisite graph and diagnostic for two under-served Indian transitions, inside a voice tutor that works from the student's own materials

`{{FILL: your name}}` · `{{FILL: programme, college}}` · Guide: `{{FILL: name}}` · `{{FILL: month year}}`

## Abstract

`{{FILL: about 200 words, written last. One sentence each: the problem; what exists; what is new; what was built; how it was evaluated (simulation, then a pilot crossover with n = …); the main result with its confidence interval; the main limitation.}}`

## 1. The problem

- Diploma holders who join engineering in the 3rd semester (DCET lateral entry) skip first-year engineering maths; their diploma maths stopped earlier and covers less, and the bridge course (VTU's Additional Mathematics I and II) runs alongside everything else at a fixed pace (plan §1, §4.2).
- Students who switch boards, mostly State board or ICSE to CBSE at class 11, meet topics, depth and notation their old board never taught (plan §1, §4.2).
- Students who fall behind in classes 8–12 work harder on this year's chapter while the real gap is from earlier years (Muralidharan et al., NBER w22923).
- **No published data** exists on lateral entrants' or board switchers' maths gaps, by skill or by year (plan §4.6). `{{FILL: anything your guide or the exam section shared about Additional Mathematics pass and repeat rates, with permission and the source}}`

## 2. What already exists

Say this plainly; none of Cognify's parts is new on its own (plan §2).

| Already done | By |
|---|---|
| Diagnosing gaps from earlier years with a prerequisite graph | Embibe, Mindspark, Gooru Navigator, ConveGenius CG PAL |
| Bayesian knowledge tracing | Embibe, Mindspark |
| Voice tutors that draw on a whiteboard | YoLearn.ai, Fermi.ai, Edza AI |
| A Mac companion that sees the screen and points | Clicky (open source; Cognify's reference for platform techniques) |
| Foundation catch-up for grades 6–10 | Khan Academy India; Karnataka's announced AI tutor for classes 8–12 |

The evidence these build on: teaching at the right level works (Mindspark +0.36 SD in 4.5 months; Teaching at the Right Level across six Indian RCTs); a structured AI tutor beat in-class active learning by 0.63 SD (Kestin et al. 2025); plain GPT-4 raised practice scores but lowered exam scores (Bastani et al., PNAS 2025). `{{FILL: check every figure against its source before submitting; plan §2 and §5 have the links}}`

**What this project does not claim:** the first AI tutor, the first gap diagnosis, the first knowledge graph, or the first voice-and-whiteboard tutor.

## 3. Contribution

1. **A dataset:** a route-aware prerequisite graph for the lateral-entry route (Karnataka diploma C-20/C-25 → VTU and RVCE first-year maths and Additional Mathematics), `{{FILL: n skills, n edges, n topic clusters}}`, with mappings by curriculum and year, and its hub and uncertain edges reviewed by `{{FILL: n}}` RVCE maths faculty.
2. **A diagnostic:** a placement test on that graph, and how many questions it needs to classify a student's skills compared with a full fixed test (section 6.2).
3. **An evaluation:** a pilot crossover before the Additional Mathematics exam (section 6.3).

## 4. The system, briefly

Two pages at most, with one diagram (plan §6.1). Cover: the skill graph and its board mappings (plan §4); the learner model (BKT per skill, graph propagation, the knowledge-space placement test, FSRS reviews; plan §6.2); the teaching rules the engine enforces, with the evidence behind them (plan §5); grading by code and a computer algebra system, with Claude labelling working only (plan §6.3); the voice, pointing and canvas inherited from Curzor. `{{FILL: a screenshot of the Map and of a tutoring session, taken with no personal data on screen}}`

## 5. Method

### 5.1 Building and checking the graph

How skills and edges were extracted from the official syllabi (topic lists and page references only; no textbook text), merged and checked: the structural checks (no cycles, transitive reduction, at most about 4 prerequisites per skill, every goal reachable), the outside checks, and the faculty review (plan §4.4). `{{FILL: graph/README.md's summary; the review: who, how many edges, agreement (Cohen's κ on the gold sample of about 150 edges) and the precision of "essential" edges}}`

### 5.2 Simulation

Before any student: simulated students to tune the placement test and the learner model, and 30–50 scripted students run through the tutor, with the transcripts audited (plan §10). `{{FROM docs/simulation/: the simulator's design: how simulated students are generated (abilities, slips, guesses, gaps), how many, the seeds}}`

### 5.3 The pilot

The design and its reasons, from pilot-protocol.md: the crossover, the topics and how they were matched, randomisation (seed `{{FILL}}`), timing, what "the usual way" meant, supervision, fidelity. The tests, from tests-guide.md: who wrote them, the blueprint, parallel forms, blind marking and second marking. The analysis plan from data-and-analysis.md, section 5, and whether it was registered (`{{FILL: link}}`). The power: with `{{FILL: n}}` participants the paired test detects dz ≥ `{{FILL}}` at 80% power (`evaluationCli power`).

## 6. Results

### 6.1 The graph

`{{FILL: size by band and strand; how many edges each check removed or flagged; review agreement; examples of route gaps it found (skills the destination assumes at core depth that the diploma taught not at all or only at intro)}}`

### 6.2 Simulation results

`{{FROM docs/simulation/: placement: share of skills classified (known/unknown) after 10, 20 and 30 questions, against a full fixed test; mean and range over simulated students}}`

`{{FROM docs/simulation/: placement accuracy: agreement of the classification with the simulated true state; the questions needed to reach 75% classified (the plan's target is 30 or fewer)}}`

`{{FROM docs/simulation/: learner-model tuning: the chosen guess, slip and learning values and the AUROC / log loss of next-answer prediction on simulated data, against the global average}}`

`{{FROM docs/simulation/: scripted-student audit: answer leaks per 100 turns, maths errors per 100 turns, correct answers marked wrong, by persona (confident-but-wrong, "just tell me", Kannada-first, a class-8 gap)}}`

### 6.3 Pilot results

`{{FROM evaluationCli pilot: paste the generated section (participants, scores by condition, the paired comparison with the primary outcome, the delayed test, the order and topic checks, by track, notes on method)}}`

`{{FILL: fidelity: sessions delivered as planned, mean minutes on task per condition, deviations, maths errors the supervisors noticed}}`

`{{FILL: the optional perception survey, reported separately and not as evidence of learning}}`

### 6.4 The learner model on real students

`{{FROM evaluationCli learner-model: paste the generated section (placement validity on held-out questions; next-answer prediction against the global average; calibration)}}`

`{{FILL: what the placement tests found: the most common gaps among this cohort of lateral entrants, by skill and by the year they're usually taught (plan §4.6); only aggregate counts}}`

## 7. Discussion

`{{FILL: what the results mean, starting from the confidence intervals: the size of effect the pilot supports and the size it rules out; how it compares with Kestin et al. (0.63 SD) and Mindspark (0.36 SD), being careful that those were different designs and outcomes; what the delayed test says about retention; whether the crossover checks raise any doubt; what surprised you in the transcripts}}`

## 8. Limitations

Keep these, and add what the pilot itself showed:
- **A small pilot.** `{{FILL: n}}` participants detect only effects of about dz ≥ `{{FILL}}`; per-track results are descriptive.
- **One site, volunteers, supervised.** Students who volunteer may be more motivated; an adult was always present, which is not how a tutor is used at home.
- **The comparison is with guided self-study,** not with a teacher or the bridge course itself.
- **Short-term outcomes.** One 40-minute session per topic and a two-week delayed test; nothing about the Additional Mathematics exam itself `{{FILL: unless you obtained exam results with consent}}`.
- **Novelty.** A new tool can help for a while because it is new.
- **The builder evaluated the tool.** Mitigated by faculty-written tests, blind marking and a pre-specified analysis, but not removed.
- **Not blind for students or supervisors.**
- **Carryover is possible** in any crossover; the check for it has little power.
- **The graph is partly LLM-built.** Faculty reviewed the hub and uncertain edges only; other edges carry their confidence values.
- **Mac prototype.** These students mostly use Android phones (plan §2); the graph and diagnostic are plain data and TypeScript and could move, but the pilot ran on one Mac.
- **Runs on the investigator's Claude subscription.** A wider version would need the API and a backend (plan §11).
- **Satisfaction isn't learning** (plan §5, rule 23): the perception survey is not evidence.

## 9. Ethics

`{{FILL: approval body and reference; consent (adult consent; parent consent plus the child's assent for under-18s; forms in English, Kannada and Hindi, translations checked by native speakers); an adult present; voluntary, no effect on marks; pseudonymous codes and local storage; no audio kept on the Mac and what the third-party services received; when the data will be deleted. See ethics.md.}}`

## 10. Future work

`{{FILL: the board-switch route (v1.1) and Catch-up (v1.2); a larger, longer trial ideally with exam outcomes; Kannada and Hindi explanations measured properly (no controlled study of code-mixed AI maths tutoring exists yet, plan §5 rule 22); a phone version; the cohort's gap data as a dataset in its own right}}`

## References

`{{FILL: everything cited, in one style (the college's). Start from the links in plan §2 and §5 and the methods references in data-and-analysis.md, section 6, checking each against the original.}}`

## Appendices

- A. Pilot protocol (pilot-protocol.md), as frozen before the first session, with the list of changes.
- B. The tests' blueprint and one form (not every form, if they will be reused).
- C. Information sheet and consent and assent forms, in each language used.
- D. The analysis: the git commit of `bridge/src/evaluation/` used, and the commands run (data-and-analysis.md, section 3).
- E. `{{FILL: graph statistics, extra tables}}`
