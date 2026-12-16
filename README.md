<div align="center">

# Cognify

**A maths tutor for the Mac that finds where your foundations broke, and teaches from there.**

![Platform](https://img.shields.io/badge/platform-macOS%2027-black)
![App](https://img.shields.io/badge/app-Swift%20%2F%20SwiftUI-orange)
![Bridge](https://img.shields.io/badge/bridge-TypeScript%20%2F%20Node%2024-3178c6)
![Models](https://img.shields.io/badge/knowledge%20tracing-PyTorch-ee4c2c)

[What it does](#what-it-does) · [How it works](#how-it-works) · [Getting started](#getting-started) · [Knowledge tracing](#knowledge-tracing) · [Status](#status) · [Contributing](#contributing)

<img src="docs/images/today.png" alt="The Today screen: the day's session planned step by step, due reviews, gaps fixed and an exam countdown" width="820">

</div>

> The screenshots are drawn from the real app code with example data, which is what the "Sample" badges mean.

## The problem

A student who fails engineering maths is often not failing engineering maths. They're missing something from class 8 or 9 that everything since has been built on. Cognify looks for that gap and starts there.

It's built first for **diploma holders joining engineering by lateral entry**, who skip classes 11 and 12. Students **switching boards** and students **catching up** come next.

## What it does

| | |
|---|---|
| **Placement test** | About 30 questions. Each answer also says something about the skills around it, so a short test covers a lot of the map. |
| **Knowledge map** | 486 skills from class 5 to second-semester engineering, showing what's mastered, what's ready to learn and where the gaps start. |
| **The board** | Graphs, geometry, number lines, fraction bars, typeset working, charts and more, drawn as the tutor talks. |
| **Tutor sessions** | Claude teaches by voice or text, draws on the board and points at the screen. The lesson plan and the grading are done by code, not by Claude. |
| **Practice** | Questions with step-by-step hints. Two misses in a row trigger a check on the skill underneath. |
| **Mix-up tracking** | Spots when a wrong answer matches a known misconception, says when it keeps coming back, and asks another question that tests the same idea. |
| **Reviews** | Spaced repetition (FSRS), so mastered skills stay mastered. |
| **Languages** | Explanations in English, Kannada, Hindi or a mix. The Indian languages are a preview until native speakers have checked them. |
| **Desktop companion** | Hold `fn` to talk. Cognify lives in the notch, can look at your screen when asked, and points at things. |

<table>
<tr>
<td width="50%" valign="top"><img src="docs/images/placement-result.png" alt="Placement result: Your gaps start at Class 9"><br><b>Placement result.</b> The earliest gaps, and what fixing each one unlocks.</td>
<td width="50%" valign="top"><img src="docs/images/tutor-session.png" alt="A tutor session on simplifying surds"><br><b>Tutor session.</b> Teach, worked example, guided practice, then on your own.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/images/map.png" alt="The knowledge map, strands down the side and classes across"><br><b>Knowledge map.</b> The real graph with an example student.</td>
<td width="50%" valign="top"><img src="docs/images/skill-forecast.png" alt="One skill's panel with a second opinion from the knowledge tracing model"><br><b>Second opinion.</b> The knowledge tracing model's view of one skill.</td>
</tr>
</table>

### The board

Claude says what to draw in the maths' own terms ("plot x² − 4x + 3, mark the turning point") and code works out the rest, so graphs are exact and nothing overlaps. Figures build up as the tutor speaks, and students can draw on them too.

<img src="docs/images/board.png" alt="Four boards: a parabola with its working, adding fractions, the unit circle, and slope and area in calculus" width="100%">

## How it works

```mermaid
flowchart LR
    subgraph Mac["Cognify.app (Swift)"]
        UI["Today · Learn · Map · Practice<br>notch island · voice · canvas"]
    end
    subgraph Bridge["bridge/ (Node + TypeScript)"]
        Tutor["Tutor engine<br>plan, steps, hints, answer guard"]
        Learner["Learner model<br>what the student knows"]
        Grade["Maths checker<br>grades every answer"]
        KT["Knowledge tracing<br>second opinion"]
    end
    Graph[("graph/<br>skills, questions,<br>misconceptions")]
    Train["kt_model/ (PyTorch)<br>training and benchmarks"]
    Claude["Claude"]
    Voice["ElevenLabs"]

    UI <-->|JSON lines| Bridge
    Graph --> Bridge
    Graph -->|simulated students| Train
    Train -->|exported weights| KT
    Tutor <--> Claude
    UI <--> Voice
```

Four ideas hold it together:

1. **Code grades, Claude talks.** A computer algebra system checks answers. Claude is told the result and never decides it.
2. **The answer doesn't slip out.** While a question is open, every sentence Claude writes is checked, and any that gives the answer away is held back.
3. **Everything comes from evidence.** Each answer is one permanent row. What the student "knows" is recalculated from those rows, so it can always be explained and rebuilt.
4. **Student data stays on the Mac,** in a local database with export and erase buttons. Chats go to Claude, and voice goes to ElevenLabs.

### The knowledge graph

| Skills | Prerequisite links | Questions | Misconceptions | Curriculum units | Routes |
|:---:|:---:|:---:|:---:|:---:|:---:|
| 486 | 1,001 | 2,755 | 1,302 | 408 | 9 |

It's built from the Karnataka diploma (C-20 and C-25), VTU, RVCE, CBSE, ICSE and Karnataka SSLC syllabi, in our own words. The maths checker verifies all but 27 of the questions; those 27 are marked for checking by hand. The authoring guide is [graph/README.md](graph/README.md).

## Repository layout

| Folder | What's in it |
|---|---|
| [`Cognify/`](Cognify) | The Mac app: SwiftUI screens, notch island, voice, screen capture, pointer |
| [`CognifyWidget/`](CognifyWidget) | The Today widget (not yet embedded in the app) |
| [`bridge/`](bridge) | The background process that owns Claude sessions, all learning logic and storage |
| [`graph/`](graph) | The knowledge graph: sources, questions, glossary, compiled build, misconception explorer |
| [`kt_model/`](kt_model) | Knowledge tracing research: datasets, models, benchmarks, plots, the app's trained model |
| [`canvas-web/`](canvas-web) | The drawing board and the maths answer field, shown inside the app |
| [`docs/`](docs) | The plan, the app–bridge protocol, language research, simulations, pilot study documents |
| [`tools/`](tools) | Offline Swift checks, UI snapshots, small helpers |

## Getting started

**You need** macOS 27, Xcode with the macOS 27 SDK, Node 24, [XcodeGen](https://github.com/yonaskolb/XcodeGen), an Anthropic API key (or a Claude subscription) and an ElevenLabs key for voice. Python 3.12 is only needed for `kt_model/`.

```bash
git clone https://github.com/Arun-Sanjay/Cognify.git && cd Cognify

# 1. The bridge and the web pages
(cd bridge && npm ci && npm run build && npm run build:tools)
(cd canvas-web && npm ci && npm run build)

# 2. Your keys (both files are gitignored: never commit them)
cp .env.example .env                                # Anthropic key
cp cognify.local.example.json cognify.local.json    # Node path, ElevenLabs key and voice

# 3. The app
xcodegen generate
open Cognify.xcodeproj                              # then Cmd+R
```

**Not on Arun's Apple developer team?** Change `DEVELOPMENT_TEAM` in `project.yml` to yours, and the team prefix of the app group in both `.entitlements` files, before running `xcodegen generate`.

The first launch opens a welcome tour that asks for the permissions and helps you pick a route.

### Checks

| What | Command |
|---|---|
| Bridge: learning logic, tutor, graph, grading | `cd bridge && npm test` |
| Mac app logic | `tools/swift-checks/run.sh` |
| Pictures of the app's screens, without running it | `tools/ui-snapshots/run.sh <output folder> [name]` |
| Board and maths field | `cd canvas-web && npm test && npm run check` |
| Knowledge graph | `cd bridge && npm run graph:check` |
| Knowledge tracing | `cd kt_model && PYTHONPATH=src python -m pytest tests` |

`npm test` rebuilds the bridge the app runs from, so quit Cognify first.

## Knowledge tracing

Knowledge tracing predicts whether a student will get the next question right. The work in `kt_model/` has two parts.

### 1. The research benchmark

25,000 simulated students, 24 concepts and 1.49 million answers. Every model is scored on the same 292,939 answers from 5,000 students it never saw.

| Model | Accuracy | ROC-AUC | Accuracy when it skips the least certain 20% |
|---|---:|---:|---:|
| BKT | 74.65% | 0.794 | 79.69% |
| SAKT (mean of 3 seeds) | 78.03% | 0.829 | 83.48% |
| DKT | 78.54% | 0.836 | 83.99% |
| AKT | 79.41% | 0.845 | 84.96% |
| AKT blend | 79.51% | 0.847 | 85.14% |
| Nine-model weighted ensemble | 79.68% | 0.849 | not measured |

More in [kt_model/RESULTS.md](kt_model/RESULTS.md). Methodology and formulas: [PDF](kt_model/results/Cognify_Methodology_and_Formulas.pdf).

### 2. The model inside the app

The benchmark's concepts aren't Cognify's skills, so AKT was trained again on 23,000 students simulated on the real maths graph (392 skills, 2,168 questions, 1.7 million answers). The bridge runs it directly, without Python.

| Model, on the same 222,863 answers | Accuracy | ROC-AUC |
|---|---:|---:|
| The app's learner model | 68.16% | 0.744 |
| BKT fitted to this data | 70.62% | 0.757 |
| **AKT (shipped)** | **71.30%** | **0.774** |

> [!IMPORTANT]
> **Every number above comes from simulated students.** AKT learned from the same simulator it's tested on, which favours it. So in the app it's a labelled *second opinion* on a skill, and it changes nothing about placement, mastery or what's taught next. `evaluationCli learner-model --knowledge-tracing` compares both models on real answers, which is what should settle it.

Retraining steps are in [kt_model/README.md](kt_model/README.md#the-model-inside-the-mac-app).

### Misconceptions

A mix-up counts once per question, becomes a recurring pattern on the second question, and clears after two different questions are answered correctly without help. To browse the whole graph of questions, wrong answers and remedies:

```bash
cd bridge && npm run graph:explorer    # writes graph/explorer/output/misconceptions.html
```

## Status

| Area | State |
|---|---|
| Voice companion, canvas, lessons | Built |
| Knowledge graph | Built; the prerequisite links still need a faculty review |
| Placement, practice, reviews, tutor, Today, Map | Built and tested offline; not yet used with real students |
| Knowledge tracing and misconception patterns | Built and tested offline |
| Kannada and Hindi | Preview; need a native speaker's review |
| Widget | Written, not yet embedded in the app |
| Pilot study | Protocol, consent forms and analysis tools are ready; not started |

**Known limits**

- The placement test misses its own target. In simulation, 30 questions placed 53% of the skills in scope (92% of those correctly) against a goal of 75%. That was measured on an earlier, 404-skill version of the graph. [Details](docs/simulation/placement-real-graph.md).
- The tutor's persona is a draft.

## Contributing

| Who | Work |
|---|---|
| [Arun Sanjay](https://github.com/Arun-Sanjay) | The Mac app, bridge, knowledge graph, learner model and tutor |
| [fataldestiny06](https://github.com/fataldestiny06) | Synthetic dataset and generator, DKT and AKT models, selective prediction study, methodology and flowcharts |
| [Sanath-Reddy](https://github.com/Sanath-Reddy) | Fixed-split benchmark, BKT and SAKT, AKT improvements, ensembles, misconception graph, explorer and feedback rules |

**Branches**

| Branch | What it is |
|---|---|
| `main` | The Mac app and everything in this README. Start here. |
| `web-app` | The earlier web version (FastAPI + React), kept as it was |
| `kt-methodology-plots`, `feat/kt-benchmarks-misconceptions` | Merged into `main`; kept for reference |

**Working together**

1. Branch from `main` and open a pull request back into it.
2. Run the checks for the part you changed.
3. Keep keys, real student data and textbook text out of the repository. It's public.
4. [AGENTS.md](AGENTS.md) is the detailed guide to every part of the code. Update it when you change how something works.

**Read next:** [the plan](docs/cognify-plan.md) · [the app–bridge protocol](docs/learning-protocol.md) · [writing graph content](graph/README.md) · [the pilot study](docs/evaluation/README.md)
