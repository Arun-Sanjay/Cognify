# Cognify: build plan

Written 2026-11-13, from five research reports run the same day: knowledge tracing, the curriculum graph, teaching evidence, the macOS platform and design, and existing Indian products. Sources are linked inline. Anything marked *(unverified)* or *(my design)* still has to be tested.

## 1. What Cognify is

Cognify is a personal AI tutor that lives on the Mac. It finds **where a student's foundations actually break**, often years before the chapter they are failing, then teaches from there by voice. It draws on a whiteboard, points at the student's own PDFs and screen, and keeps track of what they know until the gap is closed.

It starts with three groups of students:

| Track | Who | What goes wrong today |
|---|---|---|
| **Diploma → Engineering** | Diploma holders who join engineering in the 3rd semester by lateral entry (DCET in Karnataka) | They skip first-year engineering maths. VTU makes them take Additional Mathematics I and II anyway, but the bridge course runs alongside everything else at a fixed pace. Their diploma maths stopped earlier and covers less (see §4). |
| **Board switch** | Students who move to a harder board, mostly State board or ICSE → CBSE at class 10 → 11 | The new board assumes topics, depth and notation the old one never taught. Class 11 maths and physics build straight on that. |
| **Catch-up** | Underperforming students in classes 8–12 | They work harder on this year's chapter, still don't understand it, and give up. The real gap is from earlier years. In Delhi, the average grade-6 student tested by Mindspark was about 2.5 grade levels behind, and the gap grew every year ([Muralidharan et al., NBER](https://www.nber.org/papers/w22923)). |

**The long-term vision:** one tutor that knows you, for anything you want to learn. The three tracks are where it starts, because each has a clear, measurable gap.

**Why this beats opening Claude or ChatGPT in a browser:**
- **It sees what you see.** It can read your screen and your PDFs, point at the exact step that confuses you, and draw over it.
- **It remembers what you know.** A learner model, not chat history, tracks every skill in the graph, so the next session starts where you are.
- **It runs a plan, not a chat.** Diagnose → teach → practise → check → review is enforced in code. Plain chat tutors make practice scores go up and exam scores go *down* (§5).
- **It checks the maths.** Answers are verified by a computer algebra system, not by the model's judgement.
- **It's built for learning**, with features a chat app won't add for one audience: syllabus maps by board, an Indian-curriculum prerequisite graph, spaced reviews, and Kannada/Hindi explanations.

## 2. Prior art and what is new

**Be honest about this. Evaluators can check it in minutes.** None of Cognify's parts is new on its own:

| Already done | By |
|---|---|
| Diagnosing gaps from earlier years with a prerequisite graph | **Embibe** (a 75,000-node graph that pulls in "prerequisite concepts from previous grades"), **Mindspark** (adaptive maths at the student's real level), **Gooru Navigator**, **ConveGenius** CG PAL |
| Bayesian knowledge tracing | Embibe, Mindspark |
| Voice tutors that draw on a whiteboard | YoLearn.ai, Fermi.ai, Edza AI |
| A Mac companion that sees the screen and points | Clicky (open source, Curzor's own reference) |
| Foundation catch-up for grades 6–10 | Khan Academy India; Karnataka's announced AI tutor for classes 8–12 (with IIT Dharwad, 2026–27 budget; no design public) |

**What the check found nobody doing**, which is Cognify's real contribution:

1. **A route-aware prerequisite graph.** It models where a student *came from* and where they're *going*: Karnataka diploma maths → engineering maths and Additional Mathematics I/II, or State board / ICSE class 10 → CBSE class 11. The diagnostic then asks "what did your old curriculum never teach, or teach too lightly, that the new one assumes?" Every product found either makes you pick one board or places you by grade.
2. **Any adaptive tool at all for diploma-to-engineering maths.** Only human-taught bridge courses exist (VTU's non-credit Additional Maths, with a 40% pass mark).
3. **The combination, on the student's own material.** The route-aware diagnosis drives a voice tutor that teaches from their own textbook PDFs and screen.

**How to pitch it:** "a route-aware prerequisite graph and diagnostic for two under-served Indian transitions, inside a voice tutor that works from the student's own materials." The contribution has three parts:
- **a dataset:** the route graph, checked by RVCE maths faculty;
- **a diagnostic:** how many questions it needs to match a full fixed test;
- **an evaluation:** a pilot before the Additional Maths exam.

**Don't claim** a "first AI tutor", the first gap diagnosis, the first knowledge graph, or the first voice-and-whiteboard tutor.

**What this changes in the plan:**
- **The tracks are built in order of how new they are.** Diploma → Engineering first, Board switch second. Catch-up comes third: it overlaps most with Mindspark, Khan Academy and Karnataka's own tutor.
- **The graph's route data is the crown jewel**, and the learner model's priors come straight from it (§6.2).
- **The base rate is strong.** Mindspark (+0.37 SD in 4.5 months in Delhi) and ConveGenius (about 2.3× learning gains in an Andhra Pradesh RCT) already show that teaching at the right level works. Cognify applies that to the route problem.
- **Be candid that these students mostly use Android phones.** The Mac app is the prototype. The graph and the diagnostic are plain data and TypeScript, so they can move to a phone later.

## 3. Decisions at a glance

| Area | Decision | Why |
|---|---|---|
| Starting point | Fork of Curzor at 74af62b (this repo). Keep **everything**: island, voice, pointer, canvas, projects, materials, prep, lessons, Quick Step Guide, agent packs. | It already does the hard parts (voice, screen, PDFs, drawing, prepared lessons). Cognify adds the learning brain on top. |
| Platform | Native macOS app in Swift/SwiftUI, **deployment target macOS 27.0** (this Mac runs 27.2). | It only has to run on your Mac. 27 gives the on-device model with an 8K context and image input, plus Indian-language speech recognition. Liquid Glass, document OCR and Spotlight intents need 26 or later anyway. |
| AI | Claude through the existing Node bridge and the Claude Agent SDK, on your subscription (no API key, the same rule as Curzor). | It's already built and measured. For the course project, students use Cognify on your Mac, supervised (§10), so the subscription covers it. |
| Models | **Live tutoring:** Sonnet 5.5. **Prep, graph building, item writing:** Opus 5.5. **Cheap side jobs** (tagging, titles, session summaries): Haiku 5.5 or Apple's on-device model. | Sonnet is fast enough for voice. Opus writes better lessons offline. On the 5.5 models text after a tool call arrives in one burst, so live turns are designed to need few tool calls (§6.5). |
| On-device AI | Apple **Foundation Models** for small jobs only: sorting a spoken utterance, tagging concepts, summarising sessions, drafting flashcards, offline fallback. **Never for maths grading.** | It's free and instant, but Apple itself lists "basic math" as a task to avoid ([Apple](https://developer.apple.com/documentation/foundationmodels/generating-content-and-performing-tasks-with-foundation-models)). |
| Learner model | **BKT per skill**, plus **graph propagation**, a **Knowledge Space Theory placement test** (ALEKS-style) and **FSRS reviews**. All in TypeScript in the bridge, no ML server. | Deep knowledge tracing needs big datasets, and LLMs make poor probability models (zero-shot AUC about 0.5). This combination works from day one (§6.2). |
| Knowledge graph | One skill graph that belongs to no board, with versioned board and diploma mappings on top. Hand-reviewable YAML in the repo → JSONL in the Learning Commons shape → SQLite. Validated by `npm test`. Built from the official syllabi with Opus, then checked by faculty. | Syllabi change every year and skills don't. It's diffable, and LLM-built prerequisites need human checks (§4). |
| Storage | Chats, projects and materials stay as folders in `~/Documents/Cognify/`. The **learner model** goes in one SQLite file, `~/Library/Application Support/Cognify/learner.sqlite`, written by the bridge (`node:sqlite`, built into Node 24) and read by the app (GRDB). | Evidence is append-only and queried by the dashboard. One file both sides can open. |
| Maths checking | **CortexJS Compute Engine** (MIT) for symbolic equivalence, **mathjs** (Apache-2.0) for numbers. | Grading with code, not judgement, is the single most-repeated finding in the tutoring trials (§5). |
| Maths input | **MathLive** (MIT) maths field in a small web view, plus a photo of handwritten working (Continuity Camera from an iPhone), read by Claude's vision and confirmed by the student. | Students must be able to type `\frac{x^2-1}{x-1}` without knowing LaTeX. |
| Maths display | **SwiftMath** in the chat, with KaTeX as a fallback. **MathJax 4 SVG** images on the Excalidraw canvas. | SwiftMath is native and fast for streaming. MathJax makes self-contained SVG for the canvas. |
| Voice | Keep ElevenLabs (Scribe for speech-to-text, streaming TTS). Add Apple **SpeechTranscriber** for instant draft captions, offline use, and Hindi/Kannada. | ElevenLabs sounds best. Apple's recogniser on this Mac has en-IN, hi-IN and kn-IN. |
| Push-to-talk | **Hold fn (🌐)**, like Wispr Flow. Curzor keeps Control+Option, so both apps can run. | Two apps can't share one shortcut. You set "Press 🌐 key to: Do Nothing" once in System Settings. |
| Look | "Ink and living light": a dark ink base with an Apple Intelligence-style glow whose colours mean something (§7). | Your brief: Wispr Flow's calm dark minimalism plus the friendly colourful glow. |

## 4. The knowledge graph

### 4.1 Shape: one skill graph, with board mappings layered on top

**One skill graph that belongs to no board.** On top of it sits a **mapping layer** per curriculum, tagged by academic year.
- **Skills** are stable. "Solve a quadratic by the formula" is the same skill on every board.
- **Mappings** churn:
  - CBSE class 9 moved to the new NCF-SE 2023 syllabus and the new NCERT book *Ganita Manjari* in 2026-27.
  - New NCERT books for classes 10 and 11 are reported for 2027-28.
  - Karnataka's education-policy commission has recommended dropping NCERT books (under cabinet review since May 2026).

  So mappings get re-versioned each year, and the skills don't move.

**One maths spine from class 5–6 foundations to the end of first-year engineering.** All three tracks meet on it:
- Catch-up needs classes 6–10.
- Board switchers need classes 9–11.
- Lateral entrants need class 10, then the class 11–12 maths they never took (a diploma skips PUC entirely), then first-year BE.

**Size, for the full spine:**

| Band | Skills (estimate) |
|---|---|
| Classes 5–8 foundations (fractions, integers, ratio, exponents, linear equations, mensuration) | 140–170 |
| Classes 9–10 | 150–180 |
| Classes 11–12 | 200–240 |
| Diploma-only skills (most diploma maths maps onto existing skills) | 15–25 |
| First-year BE (multivariable and vector calculus, linear algebra, ODEs, numerical methods, Laplace) | 100–130 |
| **Total** | **≈ 600–750 skills in ≈ 120 topic clusters, ≈ 1,000–1,600 "requires" edges** |

A **skill** is something you can teach in 15–30 minutes and check with one or two questions. For scale, the US Common Core coherence map has 757 prerequisite links across all of K–12 maths.

### 4.2 What gets built first

Built in the same order as the tracks (§2):

**v1, the lateral-entry route (≈ 300–400 skills)**
- **Goal skills:** first-year BE maths. VTU 2025 scheme 1BMATS101 (Calculus & Linear Algebra, verified) and 1BMATS201 (contents unverified), plus RVCE's 2025 first-year maths courses (MA211T*, MA221TA). RVCE's PDFs are currently blocked, so get those from faculty. Additional Mathematics I/II and their RVCE bridge-course equivalent are, in effect, a compressed first year, so they're the same goals.
- **The diploma origin layer, both versions:**
  - **C-20 20SC01T** is what current lateral entrants studied: matrices and determinants, straight lines, trigonometry, and differential and integral calculus.
  - **C-25 25SC11I** (verified from DTE) is in force from 2025-26, so these students reach BE around 2028: 2×2 matrices and Cramer's rule, vectors, trigonometry, complex numbers, limits.
- **The gap layer:** the class 11–12 maths a diploma never taught (functions, sequences, binomial, conics, 3D, the rigour of limits, derivatives and integrals, probability), plus the class 8–10 foundations everything rests on.

**v1.1, the board-switch route.** Most of these skills already exist after v1.
- **CBSE classes 9–11, 2026-27** (verified from the official PDFs). Class 11 is the jump: functions and their graphs, unit-circle trigonometry with compound and multiple angles, complex numbers, inequalities, P&C, binomial, GP, straight lines, conics, intro 3D, limits and derivatives.
- **Karnataka SSLC/PUC as a thin "delta" on NCERT.** SSLC has been NCERT-based since 2018-19 (unverified for now).
- **ICSE/ISC as a delta.** For example, ICSE class 10 teaches commercial maths and matrices without determinants, and CBSE teaches neither.
- **A new mismatch from 2026-27:** a Karnataka class 9 student moving to CBSE class 10 in 2027 misses CBSE's new class 9 topics (GP, early trigonometry, slope).

**v1.2, Catch-up.** Fills in classes 5–8 thoroughly.

**Physics later.** Class 11 physics uses vectors and calculus before maths teaches them. It's often said; no study was found.

### 4.3 Schema

Write the graph by hand in YAML per strand (`graph/src/*.yaml`) so it's easy to review in a diff. Compile it to JSONL in the same shape as the Learning Commons export (`graph/build/nodes.jsonl`, `relationships.jsonl`), and from there to SQLite for the app.

- **Skill:**
  - `id` (`ALG.QUAD.FORMULA`), `name`, a description in our own words
  - `kind`: concept, procedure or representation
  - `strand`, `cluster`, typical grade band
  - `mastery_check`, example items, misconceptions
  - alignments: CCSS ID, Learning Commons ID
  - `provenance` (llm / expert / data), `confidence`, `reviewed_by`, `version`
- **CurriculumItem:**
  - `board` and `framework_version` (`CBSE-2026-27`, `DTE-C20`, `DTE-C25`, `VTU-2025`, `RVCE-2025`, `KSEAB-2026-27`, `CISCE-2026-27`)
  - grade or semester, course code, unit and chapter
  - `section_ref`: book, chapter, section and page, stored **as a reference and never as copied text**
  - NCF competency codes, marks or hours
- **Edges:**
  - `Skill —requires→ Skill`, with `strength` (essential / helpful), `rationale`, `evidence[]` and `confidence`. The learner model's `conf` (§6.2) comes from these.
  - `Skill —relatesTo↔ Skill`
  - `CurriculumItem —covers→ Skill`, with depth (intro / core / extended) and order
  - `Item —assesses→ Skill`
  - `Misconception —hinders→ Skill`
- **The route diff falls out of the mappings.** A skill the destination covers at "core" depth, which the origin covers not at all or only at "intro", gets the learner model's 0.30 prior. This is the route-aware part nobody else does.

### 4.4 Build and validate

1. **Ingest** the official syllabus PDFs (CBSE 2026-27, DTE C-20/C-25, VTU and RVCE 2025, KSEAB/PUC, CISCE). Keep only headings, outcomes and topic lists. The existing materials pipeline (`extractText.ts`, `cognify-pdf`) already does the PDF part.
2. **Extract skills.** Opus turns each chapter into strict-JSON candidate skills, each citing the page it came from. Curzor's prep already runs Opus with structured output, validation and one repair attempt.
3. **Merge duplicates across boards.** Cluster similar candidates, let Opus propose merges, and a person approves them.
4. **Propose edges** only for likely pairs: same or neighbouring strand, earlier or equal grade. Ask for **direct** prerequisites only, run 2–3 independent passes, and keep the rationale. An edge found by two or more passes gets conf 0.9; one found once gets 0.5.
5. **Check edges against outside signals:**
   - curriculum order (an edge from a later grade back to an earlier one is suspicious);
   - the Coherence Map as a weak check for classes 6–10;
   - NCERT's own "In Class IX you studied…" recall passages.
6. **Structural checks in `npm test`:**
   - no cycles;
   - remove redundant (transitive) edges;
   - no orphans;
   - at most about 4 prerequisites per skill;
   - every goal skill reachable from foundation skills.
7. **Expert review of only the uncertain and hub edges.** RVCE maths faculty for the engineering layer; a PU lecturer and a CBSE teacher for the school layer. Measure kappa on a gold sample of about 150 edges, and aim for at least 0.9 precision on "essential" edges.
8. **Student data.** The learner model logs prerequisite violations (§6.2); ALEKS flags about 6% of its items this way. Treat them as review prompts.

The research is clear that this human step isn't optional. LLMs recover prerequisite graphs reasonably well (GPT-4 about 80% F1 zero-shot on NLP concepts; [Yang et al. 2024](https://arxiv.org/abs/2402.14293)), but they often break consistency ([Do & Sachan 2026](https://arxiv.org/abs/2609.05245)).

### 4.5 What we may use (not legal advice)

- **Don't put NCERT, KTBS, VTU or RVCE text, PDFs or exercises inside the app.**
  - NCERT's books are CC BY-NC-ND, and "no derivatives" rules out adapted text. Its textbook page reportedly forbids republication.
  - KTBS books say "Not to be republished".
  - The VTU, RVCE and DTE syllabi carry no licence.
- **Topic lists and chapter references are facts.** Store references, describe skills in our own words, and **write our own questions**.
- **A student's own PDFs are theirs.** Cognify reads them locally, as Curzor does, and never redistributes them.
- **Reuse with attribution:**
  - The **Learning Commons Knowledge Graph** (CZI, v1.17.0, CC BY 4.0 with an attribution line per record). It has 8,117 maths misconceptions (from Eedi) and the Coherence Map (CC0). It's US-based and stops below calculus, so use it for classes 5–10 misconceptions and as a check.
  - **Avoid adapting OpenStax** (now CC BY-NC-SA) and Khan Academy (CC BY-NC-SA). Non-commercial share-alike would block a later commercial version. Building on CC BY/CC0 plus our own content keeps that door open.
- **For written permission from NCERT:** secy.ncert@nic.in.

### 4.6 The evidence gap is an opportunity

No Indian study or pass-rate data on lateral entrants' or board switchers' maths could be found. The only claim ("80% of lateral entrants struggle with Engineering Maths III") has no source, and the nearest peer-reviewed work is from KU Leuven. So **Cognify's own diagnostic data is a contribution in itself**: "here is what a cohort of lateral entrants actually doesn't know, by skill and by year."

## 5. How it teaches: rules the engine enforces

These come from the trials with the strongest evidence. The common thread: **structure in code beats structure in the prompt.**

- In the Harvard physics trial, a structured AI tutor beat in-class active learning by 0.63 SD, and students took less time ([Kestin et al. 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12179260/)). The authors found that "a system prompt could not reliably provide enough structure", so their platform stepped through each problem itself.
- In Turkey, plain GPT-4 raised practice scores 48% but **lowered exam scores 17%**. A guardrailed tutor that had the solutions avoided the harm ([Bastani et al., PNAS 2025](https://doi.org/10.1073/pnas.2422633122)). Plain GPT-4 got only 51% of the problems right.
- **The warning that matters most for the Catch-up track:** in Khanmigo's Tennessee trial with low-achieving students, students wanted answers. When refused, "most students declined it most of the time", and the tutor added nothing ([KQED on Oreopoulos & Low](https://www.kqed.org/mindshift/66662/students-didnt-get-answers-from-khanmigo-they-didnt-want-its-questions-either)). Never answering is as bad as always answering.
- Teaching at a student's real level, not their grade, worked across six Indian RCTs (Mindspark +0.36 SD in 4.5 months; [Teaching at the Right Level](https://www.povertyactionlab.org/scale-ups/teaching-right-level)).

**The rules** (each is a check in the engine, not just a line in the persona):

1. **The engine owns the lesson.** A state machine (problem → part → step) gives Claude only the current step.
2. **Every prepared problem carries a verified solution** and its known misconceptions in Claude's context. Claude never solves a prepared problem from scratch.
3. **Problems from the student's own PDFs are checked before tutoring.** Solve them at least three times independently, then check with the CAS. If the answers disagree, Claude says it needs to check, and never grades against an unconfirmed answer. In one study, solving several times and comparing cut hint failures from 32% to about 0% in algebra ([Pardos & Bhandari](https://doi.org/10.1371/journal.pone.0304013)).
4. **Code grades. Claude explains.** A final answer is right or wrong by the answer key or the CAS. Claude labels steps and misconceptions as *soft evidence*.
5. **Diagnose before teaching.** After a wrong answer, classify it: slip, misconception, missing prerequisite, or language. If a prerequisite failed, branch to a short lesson on it, then return.
6. **Language failures aren't maths failures.** If the bare equation is solved but the word problem fails, rephrase or translate; don't re-teach the maths.
7. **The hint ladder:**
   - (0) "What do you think?"
   - (1) Point at the spot on the canvas or PDF.
   - (2) Name the principle.
   - (3) Show a partial or analogous step.
   - (4) Show the step. The student then does the next step, or a near-identical problem.

   The final answer never comes before an attempt plus levels 1–2.
8. **The answer guard.** The bridge checks each sentence for the final answer before it is spoken or shown, using CAS equivalence on any numbers or expressions in it, and holds it back until the ladder allows. Tutors can be talked into leaking answers ([Zhao et al., ACL 2026](https://arxiv.org/abs/2604.18660)).
9. **Don't stonewall.** After two failed attempts, or on a brand-new topic, switch to a worked example, then fade it: full example → last step blank → more blanks → solve it yourself. Worked examples give g = 0.48 in maths ([Barbieri et al. 2023](https://doi.org/10.1007/s10648-023-09745-1)).
10. **Showing an answer never ends the loop.** A "your turn" problem always follows.
11. **Catch gaming.** Rapid hint requests with no attempt, or "just tell me" again and again: ask for any partial attempt, offer an example plus a near-identical problem, and log it.
12. **Mastery comes only from unaided work.** A skill is credited from attempts made without hints. Every session ends with one problem where help is switched off.
13. **End with retrieval.** Every session closes with 2–4 no-notes questions on today's and earlier topics.
14. **Spaced, interleaved review.** Mastered skills come back at growing intervals (FSRS), and review sets mix look-alike problem types (interleaving: d = 0.83 a month later in a grade-7 RCT; [Rohrer et al. 2020](https://doi.org/10.1037/edu0000367)).
15. **Limit depth so breadth isn't lost.** About 5–7 minutes of remediation per item, and syllabus coverage is tracked. Eedi's 2026 trial saw no exam-wide gain because tutored students covered fewer topics.
16. **Short turns.** Two or three spoken sentences, then one question. Draw and point instead of reading text out.
17. **Feedback is immediate and specific:** where the error is, and what to do next.
18. **Praise the process, specifically.** No "brilliant!" for routine steps, and never "correct" when it isn't.
19. **Blame strategy, never ability.** No mindset lectures; their average effect is about zero ([Macnamara & Burgoyne 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10495100/)).
20. **Open every session with a quick win** at the student's verified level. Practice is private and ungraded, with no timers early on. For maths anxiety, ongoing practice works and five-minute pep talks don't.
21. **Make help easy to ask for and visibly worth it.** Offer "hint or example?", and show progress ("you fixed 3 class-9 gaps this week").
22. **The student picks the explanation language:** English, Kannada, Hindi or a mix. Key terms and notation stay in English and are glossed the first time (denominator = ಛೇದ / हर), and switchers move toward English over time. Claude works in English, then translates the explanation. No controlled study of code-mixed AI maths tutoring exists yet *(unverified territory; a good thing to measure)*.
23. **Satisfaction isn't success.** Students in Bastani's trial felt they learned more with the tool that hurt them. Only test scores count.
24. **Minors:** say clearly that it's an AI, follow Anthropic's guidelines for organisations serving minors ([link](https://support.claude.com/en/articles/9307344-responsible-use-of-anthropic-s-models-guidelines-for-organizations-serving-minors)), and keep an adult in the room during the pilot.

## 6. Architecture

### 6.1 The big picture

```
┌──────────────────────────── Cognify.app (Swift / SwiftUI, macOS 27) ─────────────────────────────┐
│ Island & pill (voice, glow)   Full window: Today · Learn · Map · Practice · Library · Chats      │
│ Pointer · Live-screen glow & canvas overlay · Maths field (MathLive web view) · Answer cards     │
│ Widgets · Spotlight & Shortcuts (App Intents) · Notifications · Settings                         │
│ On-device: SpeechTranscriber · Foundation Models · Vision OCR · ScreenCaptureKit · PDFKit        │
└───────────────▲──────────────────────────────────────────────────────────────▲──────────────────┘
                │ newline JSON over stdin/stdout (the Curzor protocol, extended)  │ reads (GRDB)
┌───────────────┴──────────────────── Node bridge (TypeScript) ───────────────┐  │
│ Claude sessions (Agent SDK) · marker pipeline · materials · prep · lessons   │  │
│ NEW  tutor/      session planner + step state machine + hint ladder + guard  │  │
│ NEW  learner/    evidence log, BKT, propagation, placement, FSRS             ├──┤
│ NEW  graph/      skill graph, syllabus maps, items, misconceptions           │  │
│ NEW  grading/    answer key, CAS (Compute Engine, mathjs), Claude soft labels│  │
└───────────────┬──────────────────────────────────────────────────────────────┘  │
                │                                                   learner.sqlite ┘
                ▼
      Claude (subscription): Sonnet 5.5 live · Opus 5.5 prep · Haiku 5.5 side jobs
```

The bridge stays the one place that talks to Claude and **owns** the learner data. The app shows the data, takes input, and runs the on-device frameworks. This keeps Curzor's rule: what Claude knows and what the app shows come from one source.

### 6.2 Learner model (bridge, `learner/`)

From the knowledge-tracing report. About 400–600 lines of TypeScript, written by hand.

**Data:**
- `SkillNode`: id, title, strand, grade (6–12 or diploma semester), syllabus mappings, prerequisite edges with `conf` (is it really required?) and `weight` (how much of it is used).
- `Item`: node, kind (MCQ / numeric / expression / worked), answer key, misconception-tagged distractors, reference solution, guess and slip values.
- `Misconception`: node, text, remediation.
- `Evidence` (append-only, the source of truth): student, time, node, item, phase (diagnostic / tutor / review / probe / held-out), outcome, `c` (graded probability correct), who graded it, first error step, misconceptions, hints used, time taken, and **`pPredBefore`**, the model's prediction before the update.
- `Mastery`: a cache rebuilt by replaying the evidence. It holds p, attempts, status (unknown / uncertain / ready / learning / mastered / due), the FSRS card and active misconceptions.

**Updates:**
- **Evidence strength:** `LR = [c(1−S) + (1−c)S] / [cG + (1−c)(1−G)]`. "I don't know" counts as c = 0, which stops guessing.
- **Placement** (no learning assumed): each node's log-odds is its prior plus the weighted log-LRs.
  - A success raises a skill's ancestors (κ = 0.6, decaying γ = 0.7 per hop, at most 3 hops, scaled by edge `conf`).
  - A failure lowers its descendants by the same rule.
  - Never the other way round.
- **Tutoring** is standard BKT with learning T = 0.10, applied only after instruction. Propagation is weaker (κ = 0.4), and inferred values are capped between 0.10 and 0.90, so nothing becomes "mastered" by inference alone.
- **Mastery:** p ≥ 0.95, or ≥ 0.98 for gateway skills. It also needs at least 3 direct attempts on at least 2 different items, the last one correct, and no misconception in the last 3.
- **Starting values** *(my design, tuned by simulation)*:

  | Item kind | G | S |
  |---|---|---|
  | MCQ | 0.25 | 0.10 |
  | Typed answer checked by CAS | 0.03 | 0.12 |
  | Worked solution graded by Claude | 0.03 | 0.18 |

  Slips are set higher than textbook BKT because ALEKS measured a 19% median careless-error rate.
- **Priors from the student's route:**
  - 0.75 for skills their old syllabus taught (0.6 on the Catch-up track);
  - **0.30 for skills their old syllabus never taught** (from the board or diploma diff in §4);
  - 0.5 otherwise.

**The placement test** (ALEKS / KST style), step by step:
1. **Scope:** the goal skills plus all their ancestors.
2. **Priors** from the route.
3. **Shortlist:** the 15 skills nearest p = 0.5.
4. **Pick a question:** the one with the largest expected information gain, with no more than 2 in a row from one strand.
5. **Grade it** with code. An "I don't know" button is always there.
6. **One held-out question per test** is graded but not used, to measure validity.
7. **Stop** at 30 questions, or when 85% of skills are classified, or when information gain falls below 0.05 bits after question 15. It can be split into two sittings.
8. **Output:**
   - known, unknown and uncertain skills;
   - the **outer fringe**: what the student is ready to learn now, because every prerequisite is known;
   - the **inner fringe**: the edge of what they know.

Expect 20–30 questions to classify about 75% of skills *(estimate, checked by simulation first)*. The lateral-entry route alone has 300–400 skills, so the test runs **in two levels** *(my design)*: first on the ≈120 topic clusters, then on the skills inside the clusters that come out uncertain.

**Choosing the next skill:**
- **Next skill:** from the outer fringe, the one that unlocks the most goal skills. Ties go to the lower grade first, then to skills with an active misconception.
- **Prerequisite probe:** after 2 failed attempts at X, ask one question on the weakest prerequisite of X. It can go down at most 2 levels, and this is how the Catch-up track finds the class-7 gap behind a class-10 failure.
- **Session mix:** up to about 30% of a session is due reviews.

**Reviews:**
- A mastered skill gets an FSRS card using **ts-fsrs 6.0.0** (MIT, Node ≥ 24, which we have), with desired retention 0.9.
- **Ratings:** wrong = Again; right with a hint = Hard; clean = Good.
- A review always uses a fresh item.
- A failed review sends the skill back to "learning".
- A Good on a skill quietly credits its strong prerequisites (simplified Math Academy "FIRe") *(my design)*.

**Keeping the LLM-built graph honest:**
- Every edge has a `conf`.
- The bridge logs violations, such as "B right while its prerequisite A was wrong", and flags edges for review.
- With only tens of users these are prompts for a human, never automatic edits.

### 6.3 Grading (`grading/`)

- **Order:** answer key, then CAS equivalence (Compute Engine `isEqual`, with mathjs for numeric checks at sampled points), then Claude.
- **Claude's job** is labelling working: the first wrong step and which misconception. It always gets the reference solution: with it, verification F1 rose from 0.59 to 0.97 in one study ([Daheim et al.](https://arxiv.org/html/2407.09136)). Its label becomes the soft `c`; it never overrides the CAS.
- **Handwritten working:** a photo from the iPhone (Continuity Camera) goes to Claude's vision. The student confirms the transcription, and then it's graded like typed work.
- **Grader check:** before the pilot, hand-label 100–200 worked answers and measure Cohen's κ against Claude. The target is 0.7 or higher.

### 6.4 Tutor engine (`tutor/`)

A **session planner** builds today's plan:
1. a quick win;
2. due reviews (≤ 30%);
3. 1–2 outer-fringe skills;
4. closing retrieval.

A **step state machine** runs each skill:

```
 brief ─► teach (concept unit: voice + board) ─► worked example ─► guided practice ─► independent check ─► mastered
              ▲                                        │  wrong ──► classify ──► prerequisite probe ─┐
              └────────────── re-teach from another angle ◄─ misconception ◄──────────────────────────┘
```

- **One turn brief per Claude turn.** The engine sends a short mid-conversation system message with the current step, the allowed hint level, the student's answer and its grade, the diagnosed misconception, what must not be revealed, and the language. This uses the same pattern as Curzor's metadata notes.
- **Claude's actions:**
  - **Kept from Curzor:** drawing, pointing and guide markers.
  - **New: `[[practice:item-id]]`** puts an item card on screen.
  - **New: `[[hint:n]]`** records the hint level it used, so the engine can check it against the allowed level.
- **The answer guard** sits in the stream before speech, sentence by sentence. Curzor's speech pipeline already chunks by sentence.
- **Reuse:** prepared lessons (Phase 6 of Curzor) become the "teach" units, and the lesson player plays them. Prep writes the lessons *and* the items with verified solutions.

### 6.5 Latency and voice (lessons from Curzor)

On Sonnet and Opus 5.5, text written after a tool call is held back by the API until the reply is done. That was the 24-second silence in Curzor. So:
- **Attach the screenshot when the turn starts** if the student is asking about their screen, so the screenshot isn't a tool call.
- **Practice items come from the engine**, not from Claude calling a tool.
- **Have the app speak a short filler** ("one sec") whenever a tool call is unavoidable.
- **Check Sonnet 5 first:** it streams normally after a tool call. Measure whether its tutoring is good enough for voice turns.
- **Carry over three Curzor fixes:**
  - repair drawing markers written without `draw:`;
  - keep marker text out of speech;
  - raise the TTS socket's 1 MB message limit.

### 6.6 Storage

```
~/Documents/Cognify/
  chats/…                     as Curzor (one folder per chat)
  subjects/<name>/            Curzor "projects", renamed: materials, lessons, instructions
~/Library/Application Support/Cognify/
  learner.sqlite              evidence, mastery cache, FSRS cards, sessions
  claude-workspace/           Claude Code's working folder (separate from Curzor's)
<repo>/graph/
  src/*.yaml                  skills and edges by strand, plus mappings by curriculum and year (hand-reviewed)
  build/nodes.jsonl           compiled + validated (no cycles, transitive reduction, ≤4 prereqs/skill)
  build/relationships.jsonl   in the Learning Commons export shape; loaded into SQLite for the app
  items/*.yaml                our own questions, with verified solutions and misconception distractors
```

Export: a "Download my data" button writes JSON and CSV, for the course report and for students.

## 7. Look and feel: "ink and living light"

**Base:**
- **Island:** pure black, so it blends with the notch.
- **Window and surfaces:** window `#0B0B0F`, surfaces `#141419`, cards `#1B1B22`, hairlines white at 8%.
- **Text:** `#F5F5F7`, with secondary text at 64% and tertiary at 40%.

**Cognify's spectrum** (its own, so it doesn't read as Siri): Indigo `#6C7CFF`, Violet `#A56BFF`, Rose `#FF5C9A`, Amber `#FFB15C`, Mint `#3FE0B0`.
- **The UI accent** is Violet.
- **Meaning colours:**
  - right: Mint;
  - hint or "almost": Amber;
  - wrong: soft red `#FF6464` (never a full-screen flash);
  - info: Indigo.

**The glow means something:**

| State | Glow |
|---|---|
| Listening | Narrow indigo → violet band |
| Thinking | Full spectrum, rotating |
| Speaking | Rose → amber, following the voice's loudness |
| Looking at your screen | A 300 ms mint flash around the edges (also a privacy cue) |
| Drawing on your live screen | A steady, low glow |

**How it's built:**
- **Components:** three strokes of one angular gradient (1.5 pt sharp, 4 pt blurred, 10 pt blurred). It rotates once every 6 s, or every 2.5 s while thinking, and the stops drift every 0.4 s.
- **The screen-edge glow:** one Metal shader on a click-through window. Glow fades with distance from the edge, at about 18 pt, or 28 pt while thinking. It is hidden when idle, so it costs nothing.
- **Reduce Motion:** a static gradient with a gentle pulse.

**Motion:**
- **Island:** springs (response 0.38, damping 0.82).
- **Audio bars:** 14 of them, quick to rise and slow to fall.
- **Thinking:** five dots.
- **Pointer flight:** 0.7 s along a curve, then two ripple rings.
- **Numbers:** they count up when they change.

**Type:**
- **Interface:** SF Pro.
- **Tutor explanations in the full window:** New York (serif) at 15/22, which brings Wispr's sans-plus-serif warmth in native fonts.
- **Stats:** SF Pro Rounded with monospaced digits.
- **Maths:** SwiftMath with a Times-like font that pairs with New York.

**Liquid Glass** is only for floating controls (the canvas tool palette, small buttons). The voice pill and reading cards stay solid, so they're legible over anything.

**Main screens:**
- **Today:**
  - a "Start today's session" hero card (with an estimated time);
  - due reviews;
  - a streak heat map;
  - "gaps fixed this week";
  - exam countdown.
- **Map:** the student's own knowledge graph, by strand and grade.
  - Mastered skills glow mint.
  - Ready-to-learn skills pulse violet.
  - Gaps show amber with "from class 8" labels.
  - Tapping a skill gives "learn" or "practise".
- **Learn:** the tutor session (canvas + voice + practice cards).
- **Practice:** a free practice list by skill, with maths input.
- **Library:** the student's materials (Curzor's), with a syllabus map.
- **Progress:**
  - mastery by strand;
  - weekly time;
  - recent misconceptions;
  - placement results compared with now.

## 8. Features

**v1 (the course project):**
1. **The three tracks**, built in this order: Diploma → Engineering, then Board switch, then Catch-up (§2). Each records the student's route: board and class, or diploma branch and semester. Catch-up also records the student's goals.
2. **A placement test per track** (20–30 questions), ending in a "where your foundations break" result screen with a plan.
3. **Map:** a live knowledge graph per student.
4. **Tutor sessions** that follow the rules in §5: voice, board, pointing, worked examples, hint ladder, answer guard and practice cards.
5. **Maths input:** typed in the maths field, or a photo of handwritten working.
6. **"Explain this step"** on any PDF or screen. This is Curzor's screen and PDF ability, now graph-aware: it names which prerequisite the step uses and checks whether the student has it. This is the "moment of need" feature.
7. **Reviews** (FSRS), a daily plan, a notification digest, a widget, and Spotlight / Shortcuts actions ("Start review", "Quiz me on Fractions").
8. **The Today and Progress dashboards.**
9. **Explanations in English, Kannada or Hindi**, with key terms in English.
10. **Data export** for the course report.
11. **Onboarding** (built last, §9 phase 8).

**Kept from Curzor and unchanged:**
- Quick Step Guide (good for "steps to solve" lists);
- chat and typed mode;
- projects (now "Subjects"), materials, prep, lessons;
- canvas;
- seed agent packs.

**Later:**
- science and physics graphs;
- a parent or teacher report (PDF);
- an iPad companion for handwriting;
- a bottom "Flow bar" placement like Wispr's;
- an API-key version so other students can install it;
- the Private Cloud Compute model as a middle tier.

## 9. Build phases

Each phase ends with something you check on screen. Commit after you confirm it, as with Curzor.

| # | Phase | What gets built | Done when |
|---|---|---|---|
| 0 | **Make it Cognify** | Rename everything: app, bundle ID `com.arunsanjay.cognify`, target, the `Curzor/` folder, config `cognify.local.json`, data folders, the `cognify-canvas://` scheme, Claude workspace, persona name. Regenerate with XcodeGen. Target macOS 27. Hold-fn push-to-talk. Carry over the 3 Curzor fixes. | Cognify and Curzor run side by side with separate data, and all of Curzor's checks still pass. |
| 1 | **Look and app shell** | Design tokens, glow components and the screen-edge shader, the new pill and island states, the full window's new sidebar (Today, Learn, Map, Practice, Library, Chats) with placeholder screens. | It looks and moves like the spec in §7. |
| 2 | **Knowledge graph v1** | The lateral-entry route (§4.2, ≈300–400 skills): the build pipeline and validator, C-20/C-25 diploma and VTU/RVCE mappings, 3–5 of our own questions per skill with CAS-verified solutions and misconception distractors, and the Map screen. Board switch (v1.1) and Catch-up (v1.2) come after Phase 5. | Graph checks pass, an RVCE maths faculty member has reviewed the hub and uncertain edges, and Map shows it. |
| 3 | **Learner model and grading** | `learner.sqlite`, evidence log, BKT and propagation, CAS grading, the maths field, practice cards, a **simulator** of synthetic students for tuning. | Offline tests pass. Placement classifies at least 75% of skills in 30 questions or fewer on simulated students. |
| 4 | **Placement tests** | The three track flows, the placement test, the "where your foundations break" results screen. | You and a friend each take one and the result matches reality. |
| 5 | **Tutor engine** | Session planner, step state machine, turn briefs, hint ladder, answer guard, worked-example fading, prerequisite probes, end-of-session retrieval. Lessons and items from prep. | A scripted set of 30–50 simulated students (confident-but-wrong, "just tell me", Kannada-first, a gap at class 8) passes the answer-leak and maths-error audits. |
| 6 | **Habits** | FSRS reviews, Today plan, notification digest, widget, App Intents and Spotlight, streaks, Progress screen. | A week of daily use feels right. |
| 7 | **Languages** | Kannada and Hindi explanations, glossary, SpeechTranscriber for hi-IN and kn-IN, language setting. | Explanations are checked by a speaker of each language. |
| 8 | **Onboarding** | Permissions, mic test, hotkey practice, pick a track, a sandbox lesson that points at a sample PDF and draws, then the placement test. | A new user reaches their first lesson without help. |
| 9 | **Evaluation** | Pilot and report (§10). | The report is written. |

**In parallel, from now: field work.** Only you can do these, and some take weeks.
- Ask your guide or faculty what the course expects as evidence.
- Ask the exam section or maths faculty for Additional Mathematics pass and repeat rates for lateral entrants. None are published anywhere (§4.6).
- Get RVCE's 2025-scheme first-year maths and bridge-course syllabi from faculty. The public PDFs are blocked.
- Run a short route-and-gaps survey.
- Find pilot students (lateral entrants, board switchers, a school for the Catch-up track).
- **Start the ethics approval early.** Minors need parental consent.

## 10. How we'll show it works

- **Before any students:**
  - Simulate students to tune the placement test and the learner model.
  - Run 30–50 scripted "students" through the tutor and audit the transcripts. Measure:
    - how often the answer leaks;
    - maths errors per 100 turns;
    - how often a correct answer is marked wrong.
- **The pilot: a within-subject crossover**, as in the Harvard trial.
  - Two matched topics per track: for example partial fractions and integration by parts for lateral entrants, or linear equations and fractions for classes 8–10.
  - Half the students learn topic A with Cognify and topic B the usual way (textbook or video, same time, same practice), and the other half the reverse.
  - Everyone gets the tutor, which also makes the ethics easier.
- **Tests:**
  - written before the lessons, ideally by a faculty member;
  - 10–15 questions per topic, with parallel pre and post forms;
  - near, transfer and prerequisite questions;
  - a delayed post-test after 1–2 weeks;
  - marked blind.
- **Numbers to report:**
  - normalized gain (Hake), and Cohen's dz with a 95% confidence interval;
  - a Wilcoxon signed-rank test as a check;
  - placement validity: AUROC on the held-out questions;
  - next-answer prediction: AUC, log loss and calibration, against a "global average" baseline.
- **Pilot size:** with 20 students, a paired test detects effects of about dz ≥ 0.67, and with 30, about dz ≥ 0.53. Call it a pilot and report confidence intervals.
- **Ethics:**
  - college ethics approval;
  - parental consent plus the child's assent for under-18s, with forms in Kannada and Hindi;
  - an adult present;
  - voluntary, with no effect on marks;
  - pseudonymous IDs and local storage;
  - raw audio deleted after transcription.

  India's DPDP Rules require verifiable parental consent for under-18s. That reportedly applies from about May 2027 *(unverified)*, but follow it now.

## 11. Cost

For the course project it runs on your Claude subscription, on your Mac.

If other students ever install it, it needs the Claude API. Rough per-session estimate *(my arithmetic, not measured)*:
- A 30-minute tutoring session is about 40 Sonnet 5.5 turns.
- Each turn has about 25K cached input tokens at $0.10/M, about 1.5K new input at $2/M, and about 600 output and thinking tokens at $10/M. That's about 1–1.5¢ per turn, or **about $0.40–0.60 per session**.
- Haiku 5.5 side jobs ($0.10/$0.50 per M) are negligible.
- ElevenLabs voice is likely the bigger cost; check current prices. Apple's on-device voices are free but sound clearly worse.
- Prep jobs could use the Batch API at half price.

## 12. Risks

| Risk | What we do |
|---|---|
| The AI gets maths wrong | Verified solutions, solve-three-times plus CAS for the student's own problems, and code grading. |
| Students game it or stop using it | The hint ladder plus worked examples, quick wins, and visible progress (rules 9, 11, 20, 21). |
| The LLM-built graph is wrong | Human review of hub skills, `conf` on every edge, logged violations, and capped inference. |
| Too few pilot students | Start recruiting now, and include school students. |
| New Apple APIs break on 27.x updates | Pin versions. Cognify's core never depends on the on-device model. |
| Voice silence after tool calls (5.5 models) | Attach screenshots at the start, have the engine supply items, use a filler phrase, and test Sonnet 5 (§6.5). |
| The subscription isn't for other people's use | The pilot runs on your Mac, supervised. A public version would need API keys and a backend. |
| Glass is hard to read | Solid fills for the pill and reading cards; test at both ends of macOS 27's transparency slider. |
| Cognify's own windows appear in screenshots | Exclude them with ScreenCaptureKit's content filter. |

## 13. Things only you can decide

1. **The tutor's name and personality.** Curzor's persona took two tries. I'll draft one for Cognify in Phase 0 and show it to you before using it.
2. **Which languages first:** Kannada, Hindi, or both.
3. **Who the pilot students are**, and whether a school will take part (the Catch-up track needs one).
4. **The fn key** for push-to-talk. If you'd rather keep a different key, Phase 0 is when to say.
