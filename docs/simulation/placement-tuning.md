# Placement test: tuning by simulation

Generated 2026-11-13 by `node …/learner/simulator/simulateCli.js --tuning-students 40 --out ../docs/simulation/placement-tuning.md` (seed 20261113, 732 s). Every number below comes from that run; run it again to refresh this file. The code is `bridge/src/learner/placement.ts` (the test) and `bridge/src/learner/simulator/` (this simulation); plan §6.2 "The placement test" and §10 "Before any students".

## Summary

- **With the plan's starting values** (κ 0.6, γ 0.7, 3 hops, a 15-skill shortlist), the test classified 29.9% of the in-scope skills in 30.0 questions on average, 90.2% of them correctly (results on the evaluation graphs).
- **With the tuned values** it classified 51.2% in 30.0 questions, 87.7% correctly; the weakest profile's accuracy was 85.8%. Held-out AUROC 0.77 (plan values: 0.74).
- **Acceptance** (plan §9 Phase 3: at least 75.0% of in-scope skills classified in 30 questions or fewer, with accuracy reported and aimed at 85.0%): **not met**; accuracy at or above the aim on every profile.
- Even 50 questions didn't reach 75.0% classified at the accuracy aim on the tuning graphs (68.6%).
- **On the real graph's skills** (with its missing edges, mappings and items filled in): 26.3% classified with the plan's values, 56.9% with the tuned ones, at 88.0% accuracy (weakest profile 84.8%).
- **What the graph's edges do**: on the same synthetic graphs with every edge reviewed (conf 0.9, weight 1), the tuned test classified 71.3% at 83.7% accuracy (the weakest profile 79.2%, under the aim: with every edge trusted, a slip spreads further, so false unknowns rise). Evidence spreads through conf × weight on every edge it crosses, so the faculty review of edges (plan §4.4 step 7) decides how far 30 questions go.
- **The code's defaults are the tuned values**: `defaultPlacementParameters` and `tunedPlacementPropagation` in placement.ts (the propagation reaches the learner model through its parameters, `tunedPlacementModelOverrides`).

## Method

**The test** (placement.ts) follows plan §6.2: scope = the route's goals and all their ancestors; priors from the route (0.75 taught by the diploma, 0.30 a route gap, 0.50 otherwise); the next question is the item with the largest expected gain among a shortlist of skills nearest p = 0.5, never more than two in a row from one strand; "I don't know" counts as c = 0; one held-out question, reserved at random from the scope when the test starts and asked last, is graded but never used; the test stops at 30 questions (the held-out one included), at a classified share, or when the best expected gain falls below a floor after question 15. It runs in two levels: level 1 asks at most one question per topic cluster, scored by the clusters' uncertainty (Σ n_C·h(mean p)), for a budget of questions; level 2 asks about skills inside clusters still under the classified share. Answers update the model with the placement rule the learner model uses (placementUpdate.ts): log-odds plus log LR, spread to ancestors on a success and descendants on a failure by κ·γ^(hops−1)·Π(conf × weight).

**Graphs.** Synthetic graphs shaped like the v1 lateral-entry graph (syntheticGraph.ts), different seeds for tuning and for evaluation, so the chosen values are checked on graphs they weren't tuned on:

| Used for | World | Skills | Clusters | Strands | Grades | Prereqs/skill | Max | Depth | conf 0.9 | Goals | Scope | Askable |
| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| tuning | synthetic graph 1 | 350 | 111 | 6 | 6–14 | 1.85 | 4 | 9 | 67.8% | 88 | 287 | 268 |
| tuning | synthetic graph 2 | 350 | 111 | 6 | 6–14 | 1.89 | 4 | 9 | 62.5% | 88 | 282 | 269 |
| evaluation | synthetic graph 3 | 350 | 111 | 6 | 6–14 | 1.85 | 4 | 9 | 65.0% | 88 | 285 | 270 |
| evaluation | synthetic graph 4 | 350 | 111 | 6 | 6–14 | 1.84 | 4 | 9 | 66.6% | 88 | 290 | 275 |
| evaluation | synthetic graph 5 | 350 | 111 | 6 | 6–14 | 1.83 | 4 | 9 | 65.6% | 88 | 278 | 264 |
| real graph | graph/build/graph.json | 394 | 104 | 30 | 5–14 | 1.89 | 4 | 9 | 65.1% | 163 | 377 | 377 |

**The real graph** (`graph/build/graph.json`): 394 skills, 0 edges and 0 code-checked items when this ran. Filled in for this run: prerequisite edges (none written yet): 744 synthetic edges on the real skills; route coverage (no curriculum units yet): synthetic diploma → first-year BE coverage, 163 goals; items for 377 of 377 in-scope skills (0 real items): 1527 synthetic items.

**Students** (syntheticStudents.ts). The true knowledge state is closed under essential prerequisites: a skill is known only if it wasn't missed and every *real* essential prerequisite is known, where each essential edge is real with probability equal to its conf (drawn once per graph). Then 2–3% of skills are flipped (forgetting, knowing things out of order). Misses depend on the profile and on what the route says about the skill:

| Profile | Who | Missed: foundation / diploma-taught / diploma-introduced / skipped class 11–12 / BE | Slip × | "I don't know" when unknown |
| --- | --- | --- | --- | --- |
| lateral-entrant | Typical lateral entrant: diploma topics and school foundations mostly known, the class 11–12 topics the diploma skipped mostly not, first-year BE not yet studied. | 0.06 / 0.08 / 0.50 / 0.75 / 0.85 | 1.0 | 0.35 |
| strong | Strong lateral entrant: nearly every foundation and diploma topic known, many of the skipped class 11–12 topics self-studied, some first-year BE already. | 0.01 / 0.02 / 0.15 / 0.30 / 0.50 | 0.8 | 0.30 |
| weak-foundations | Lateral entrant with weak foundations: two class-8 clusters never learned (and everything that needs them), more scattered foundation gaps. | 0.12 / 0.15 / 0.50 / 0.75 / 0.85; 2 class-8 clusters wiped out | 1.2 | 0.45 |
| careless | Typical lateral entrant's knowledge, but careless: slips 2.5× as often as the item's usual rate and rarely says "I don't know". | 0.06 / 0.08 / 0.50 / 0.75 / 0.85 | 2.5 | 0.10 |

**Answers.** Each item has its own true guess and slip, drawn around its kind's values (log-normal, spread 0.35), so the model, which knows only the kind's values (MCQ 0.25/0.10, CAS-checked 0.03/0.12), is misspecified as it will be with real items. A student who doesn't know a skill presses "I don't know" with the profile's chance, else guesses; one who knows it slips with the item's slip times the profile's multiplier. A student's answer to a given item is fixed by a seed, so every setting compared sees the same students giving the same answers (common random numbers).

**Measures**, per student, against the true state: classified share (known or unknown, of the scope); accuracy (of the classified skills, the share whose class matches the truth); false known and false unknown (of the scope); questions used; the questions it took to pass 75.0% classified. Per profile: held-out AUROC (each test's held-out prediction against its answer, pooled; plan §10's placement validity) and the adaptive questions' AUROC (expected near 0.5: the test asks where it is least sure).

**Tuning** (placementTuning.ts): a coordinate search, one group of parameters per stage, the rest held at the best so far, on 40 students per profile per tuning graph. Choice rule: among settings whose every profile has mean accuracy ≥ 85.0%, the highest mean classified share, except that the current value (the plan's, or an earlier stage's choice) stays unless another beats it by more than a point (smaller differences are within the simulation's noise); within that point, fewer questions, then higher accuracy. If none qualifies, the highest worst-profile accuracy. Stages marked *report only* show a rule's cost or a risk and never change the choice. The evaluation then uses 100 students per profile per graph.

## What was tried

### Propagation

How far should one answer's evidence spread (placement κ, γ, hops)?

| Setting | Classified | Accuracy | Worst profile accuracy | Wrong (of scope) | Questions | Held-out AUROC | Reached 75% |  |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| κ 0.4, γ 0.5, 3 hops | 17.8% | 89.3% | 85.7% | 1.9% | 30.0 | 0.72 | 0.0% |  |
| κ 0.4, γ 0.7, 3 hops | 21.0% | 89.9% | 86.9% | 2.1% | 30.0 | 0.73 | 0.0% |  |
| κ 0.4, γ 0.85, 3 hops | 24.1% | 90.5% | 88.2% | 2.3% | 30.0 | 0.74 | 0.0% |  |
| κ 0.4, γ 1, 3 hops | 27.8% | 90.6% | 89.0% | 2.6% | 30.0 | 0.74 | 0.0% |  |
| κ 0.6, γ 0.5, 3 hops | 23.7% | 89.9% | 87.2% | 2.4% | 30.0 | 0.73 | 0.0% |  |
| κ 0.6, γ 0.7, 3 hops | 28.6% | 90.1% | 88.4% | 2.8% | 30.0 | 0.73 | 0.0% |  |
| κ 0.6, γ 0.85, 3 hops | 32.5% | 90.2% | 89.1% | 3.2% | 30.0 | 0.75 | 0.0% |  |
| κ 0.6, γ 1, 3 hops | 35.8% | 90.2% | 88.9% | 3.5% | 30.0 | 0.76 | 0.0% |  |
| κ 0.8, γ 0.5, 3 hops | 28.6% | 89.3% | 86.9% | 3.1% | 30.0 | 0.74 | 0.0% |  |
| κ 0.8, γ 0.7, 3 hops | 34.2% | 89.8% | 88.4% | 3.5% | 30.0 | 0.76 | 0.0% |  |
| κ 0.8, γ 0.85, 3 hops | 37.9% | 89.6% | 88.1% | 3.9% | 30.0 | 0.76 | 0.0% |  |
| κ 0.8, γ 1, 3 hops | 41.5% | 89.1% | 87.6% | 4.5% | 30.0 | 0.77 | 0.0% |  |
| κ 1, γ 0.5, 3 hops | 32.6% | 88.6% | 86.2% | 3.7% | 30.0 | 0.75 | 0.0% |  |
| κ 1, γ 0.7, 3 hops | 38.3% | 88.7% | 86.7% | 4.3% | 30.0 | 0.76 | 0.0% |  |
| κ 1, γ 0.85, 3 hops | 42.6% | 88.6% | 86.6% | 4.9% | 30.0 | 0.78 | 0.0% |  |
| κ 1, γ 1, 3 hops | 46.0% | 88.4% | 87.1% | 5.4% | 30.0 | 0.77 | 0.0% | **chosen** |
| κ 0.4, γ 0.5, 5 hops | 17.5% | 89.0% | 84.9% | 1.9% | 30.0 | 0.71 | 0.0% | accuracy < 85% |
| κ 0.4, γ 0.7, 5 hops | 22.0% | 90.1% | 87.7% | 2.2% | 30.0 | 0.73 | 0.0% |  |
| κ 0.4, γ 0.85, 5 hops | 26.6% | 90.6% | 88.1% | 2.5% | 30.0 | 0.74 | 0.0% |  |
| κ 0.4, γ 1, 5 hops | 31.1% | 90.7% | 89.0% | 2.9% | 30.0 | 0.75 | 0.0% |  |
| κ 0.6, γ 0.5, 5 hops | 23.7% | 89.4% | 86.4% | 2.5% | 30.0 | 0.73 | 0.0% |  |
| κ 0.6, γ 0.7, 5 hops | 30.3% | 90.1% | 87.7% | 3.0% | 30.0 | 0.75 | 0.0% |  |
| κ 0.6, γ 0.85, 5 hops | 35.1% | 90.2% | 88.1% | 3.4% | 30.0 | 0.75 | 0.0% |  |
| κ 0.6, γ 1, 5 hops | 39.9% | 89.8% | 87.9% | 4.1% | 30.0 | 0.76 | 0.0% |  |
| κ 0.8, γ 0.5, 5 hops | 28.8% | 89.0% | 85.9% | 3.1% | 30.0 | 0.74 | 0.0% |  |
| κ 0.8, γ 0.7, 5 hops | 35.5% | 89.3% | 87.1% | 3.8% | 30.0 | 0.75 | 0.0% |  |
| κ 0.8, γ 0.85, 5 hops | 41.1% | 89.0% | 86.5% | 4.6% | 30.0 | 0.77 | 0.0% |  |
| κ 0.8, γ 1, 5 hops | 46.3% | 88.3% | 85.9% | 5.5% | 30.0 | 0.76 | 0.0% |  |
| κ 1, γ 0.5, 5 hops | 33.2% | 88.4% | 85.4% | 3.8% | 30.0 | 0.75 | 0.0% |  |
| κ 1, γ 0.7, 5 hops | 40.4% | 88.8% | 86.4% | 4.5% | 30.0 | 0.75 | 0.0% |  |
| κ 1, γ 0.85, 5 hops | 46.3% | 87.9% | 84.9% | 5.7% | 30.0 | 0.78 | 0.0% | accuracy < 85% |
| κ 1, γ 1, 5 hops | 52.2% | 87.2% | 83.9% | 6.8% | 30.0 | 0.77 | 0.3% | accuracy < 85% |

### Shortlist

How many skills nearest p = 0.5 should be scored for each question?

| Setting | Classified | Accuracy | Worst profile accuracy | Wrong (of scope) | Questions | Held-out AUROC | Reached 75% |  |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 5 skills | 44.7% | 87.6% | 85.5% | 5.6% | 30.0 | 0.78 | 0.0% |  |
| 15 skills | 46.0% | 88.4% | 87.1% | 5.4% | 30.0 | 0.77 | 0.0% |  |
| 30 skills | 46.9% | 88.3% | 87.2% | 5.5% | 30.0 | 0.77 | 0.0% |  |
| 60 skills | 48.8% | 88.1% | 87.2% | 5.9% | 30.0 | 0.76 | 0.0% | **chosen** |

### Selection

Score questions by expected bits (the plan) or by expected newly classified skills?

| Setting | Classified | Accuracy | Worst profile accuracy | Wrong (of scope) | Questions | Held-out AUROC | Reached 75% |  |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| information gain (bits) | 48.8% | 88.1% | 87.2% | 5.9% | 30.0 | 0.76 | 0.0% |  |
| classification gain (skills) | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% | **chosen** |

### Cluster level

How many of the questions should go to level 1 (topic clusters) before level 2 (skills)?

| Setting | Classified | Accuracy | Worst profile accuracy | Wrong (of scope) | Questions | Held-out AUROC | Reached 75% |  |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| skills only | 50.5% | 87.3% | 85.2% | 6.5% | 30.0 | 0.77 | 0.0% |  |
| 5 cluster questions | 50.1% | 87.8% | 86.3% | 6.2% | 30.0 | 0.76 | 0.0% |  |
| 10 cluster questions | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% | **chosen** |
| 15 cluster questions | 49.8% | 88.2% | 87.4% | 5.9% | 30.0 | 0.78 | 0.0% |  |

### Stopping

When should the test stop early (classified share; minimum expected gain after question 15)?

| Setting | Classified | Accuracy | Worst profile accuracy | Wrong (of scope) | Questions | Held-out AUROC | Reached 75% |  |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| stop at 80% classified, gain < 0.02 | 50.2% | 88.0% | 86.7% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| stop at 80% classified, gain < 0.05 | 50.2% | 88.0% | 86.7% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| stop at 80% classified, gain < 0.1 | 50.2% | 88.0% | 86.7% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| stop at 85% classified, gain < 0.02 | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| stop at 85% classified, gain < 0.05 | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% | **chosen** |
| stop at 85% classified, gain < 0.1 | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| stop at 90% classified, gain < 0.02 | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| stop at 90% classified, gain < 0.05 | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| stop at 90% classified, gain < 0.1 | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% |  |

### Strand rule (report only)

What does the plan's "no more than 2 in a row from one strand" rule cost? (kept as the plan says)

| Setting | Classified | Accuracy | Worst profile accuracy | Wrong (of scope) | Questions | Held-out AUROC | Reached 75% |  |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| at most 1 in a row | 49.8% | 88.1% | 86.7% | 6.0% | 30.0 | 0.78 | 0.0% |  |
| at most 2 in a row | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| at most 3 in a row | 50.2% | 88.0% | 86.7% | 6.1% | 30.0 | 0.78 | 0.0% |  |
| no limit | 50.2% | 87.9% | 86.6% | 6.1% | 30.0 | 0.78 | 0.0% |  |

### Priors (report only)

How much do the route priors matter, and how badly does a wrong route mapping hurt?

| Setting | Classified | Accuracy | Worst profile accuracy | Wrong (of scope) | Questions | Held-out AUROC | Reached 75% |  |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| route priors | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| route priors, noise σ 0.5 (log-odds) | 52.9% | 85.7% | 84.5% | 7.6% | 30.0 | 0.73 | 0.0% | accuracy < 85% |
| route priors, noise σ 1.0 | 58.1% | 80.6% | 78.3% | 11.3% | 30.0 | 0.72 | 0.0% | accuracy < 85% |
| route priors, noise σ 1.5 | 64.7% | 74.7% | 72.6% | 16.3% | 30.0 | 0.71 | 0.0% | accuracy < 85% |
| flat priors (0.5 everywhere) | 41.9% | 85.0% | 79.1% | 6.4% | 30.0 | 0.72 | 0.0% | accuracy < 85% |

### Question budget (report only)

How many questions would 75% classified take with these settings?

| Setting | Classified | Accuracy | Worst profile accuracy | Wrong (of scope) | Questions | Held-out AUROC | Reached 75% |  |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 20 questions | 37.3% | 88.5% | 87.6% | 4.4% | 20.0 | 0.76 | 0.0% |  |
| 30 questions | 50.1% | 88.0% | 86.8% | 6.1% | 30.0 | 0.77 | 0.0% |  |
| 40 questions | 60.3% | 87.7% | 86.1% | 7.5% | 40.0 | 0.76 | 0.0% |  |
| 50 questions | 68.6% | 87.7% | 85.8% | 8.5% | 50.0 | 0.78 | 6.6% |  |

## Results on the evaluation graphs

Synthetic graphs 3, 4, 5, not used in tuning; 100 students per profile per graph, the plan's values against the chosen ones.

**Plan values**

| Profile | Students | Questions | Classified (mean) | Classified (10th pct) | Reached 75% | Accuracy | False known | False unknown | Truly known | Held-out AUROC | Adaptive AUROC | Questions to 75% (median) | Stopped by |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| lateral-entrant | 300 | 30.0 | 29.3% | 25.9% | 0.0% | 90.8% | 1.5% | 1.2% | 40.5% | 0.76 | 0.50 | — | question-limit 300 |
| strong | 300 | 30.0 | 32.7% | 28.8% | 0.0% | 91.8% | 1.0% | 1.7% | 65.4% | 0.77 | 0.51 | — | question-limit 300 |
| weak-foundations | 300 | 30.0 | 28.6% | 25.2% | 0.0% | 90.0% | 1.5% | 1.4% | 31.1% | 0.72 | 0.50 | — | question-limit 300 |
| careless | 300 | 30.0 | 29.0% | 25.9% | 0.0% | 88.0% | 1.3% | 2.1% | 40.3% | 0.72 | 0.51 | — | question-limit 300 |
| all students | 1200 | 30.0 | 29.9% | 25.9% | 0.0% | 90.2% | 1.3% | 1.6% | 44.3% | 0.74 | 0.50 | — | question-limit 1200 |

**Chosen**

| Profile | Students | Questions | Classified (mean) | Classified (10th pct) | Reached 75% | Accuracy | False known | False unknown | Truly known | Held-out AUROC | Adaptive AUROC | Questions to 75% (median) | Stopped by |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| lateral-entrant | 300 | 30.0 | 49.6% | 43.2% | 0.0% | 89.0% | 2.0% | 3.5% | 40.5% | 0.79 | 0.51 | — | question-limit 300 |
| strong | 300 | 30.0 | 52.3% | 44.6% | 0.0% | 88.4% | 1.5% | 4.6% | 65.4% | 0.78 | 0.55 | — | question-limit 300 |
| weak-foundations | 300 | 30.0 | 51.6% | 45.3% | 0.0% | 87.5% | 2.4% | 4.1% | 31.1% | 0.76 | 0.52 | — | question-limit 300 |
| careless | 300 | 30.0 | 51.1% | 45.0% | 0.0% | 85.8% | 2.0% | 5.4% | 40.3% | 0.72 | 0.52 | — | question-limit 300 |
| all students | 1200 | 30.0 | 51.2% | 44.6% | 0.0% | 87.7% | 2.0% | 4.4% | 44.3% | 0.77 | 0.52 | — | question-limit 1200 |

## Results on the real graph

graph/build/graph.json's own skills, clusters, strands and grades, with what isn't written yet filled in (3 parts; see Method). This tests the real skeleton's shape, not its prerequisite structure.

**Plan values**

| Profile | Students | Questions | Classified (mean) | Classified (10th pct) | Reached 75% | Accuracy | False known | False unknown | Truly known | Held-out AUROC | Adaptive AUROC | Questions to 75% (median) | Stopped by |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| lateral-entrant | 100 | 30.0 | 25.4% | 22.5% | 0.0% | 91.4% | 0.8% | 1.4% | 27.3% | 0.78 | 0.51 | — | question-limit 100 |
| strong | 100 | 30.0 | 24.9% | 22.3% | 0.0% | 90.4% | 0.4% | 2.0% | 54.8% | 0.76 | 0.51 | — | question-limit 100 |
| weak-foundations | 100 | 30.0 | 28.8% | 23.9% | 0.0% | 91.2% | 0.8% | 1.7% | 17.5% | 0.75 | 0.50 | — | question-limit 100 |
| careless | 100 | 30.0 | 26.3% | 23.3% | 0.0% | 88.2% | 0.8% | 2.3% | 26.7% | 0.72 | 0.51 | — | question-limit 100 |
| all students | 400 | 30.0 | 26.3% | 22.8% | 0.0% | 90.3% | 0.7% | 1.8% | 31.6% | 0.75 | 0.52 | — | question-limit 400 |

**Chosen**

| Profile | Students | Questions | Classified (mean) | Classified (10th pct) | Reached 75% | Accuracy | False known | False unknown | Truly known | Held-out AUROC | Adaptive AUROC | Questions to 75% (median) | Stopped by |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| lateral-entrant | 100 | 30.0 | 55.6% | 46.7% | 0.0% | 90.3% | 1.3% | 4.2% | 27.3% | 0.78 | 0.54 | — | question-limit 100 |
| strong | 100 | 30.0 | 42.5% | 35.5% | 0.0% | 84.8% | 0.7% | 6.0% | 54.8% | 0.76 | 0.54 | — | question-limit 100 |
| weak-foundations | 100 | 30.0 | 68.3% | 60.2% | 10.0% | 88.9% | 1.9% | 5.7% | 17.5% | 0.75 | 0.53 | 28 | question-limit 100 |
| careless | 100 | 30.0 | 61.0% | 50.7% | 2.0% | 88.1% | 1.2% | 6.1% | 26.7% | 0.71 | 0.53 | 29 | question-limit 100 |
| all students | 400 | 30.0 | 56.9% | 40.3% | 3.0% | 88.0% | 1.3% | 5.5% | 31.6% | 0.76 | 0.55 | 28 | question-limit 400 |

## Reviewed graphs: every edge conf 0.9, weight 1

The evaluation graphs again, with every edge as if two passes and a reviewer agreed it is real and fully used. An upper bracket for what a reviewed graph allows; the true structure is then the drawn one with every essential edge real.

**Plan values**

| Profile | Students | Questions | Classified (mean) | Classified (10th pct) | Reached 75% | Accuracy | False known | False unknown | Truly known | Held-out AUROC | Adaptive AUROC | Questions to 75% (median) | Stopped by |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| lateral-entrant | 300 | 30.0 | 43.7% | 38.5% | 0.0% | 91.7% | 1.5% | 2.2% | 36.6% | 0.78 | 0.51 | — | question-limit 300 |
| strong | 300 | 30.0 | 46.3% | 39.6% | 0.0% | 91.3% | 1.1% | 2.9% | 62.0% | 0.80 | 0.51 | — | question-limit 300 |
| weak-foundations | 300 | 30.0 | 45.8% | 39.3% | 0.0% | 91.1% | 1.4% | 2.7% | 27.2% | 0.77 | 0.51 | — | question-limit 300 |
| careless | 300 | 30.0 | 45.4% | 40.0% | 0.0% | 88.7% | 1.3% | 3.9% | 37.0% | 0.71 | 0.50 | — | question-limit 300 |
| all students | 1200 | 30.0 | 45.3% | 39.3% | 0.0% | 90.7% | 1.3% | 2.9% | 40.7% | 0.78 | 0.51 | — | question-limit 1200 |

**Chosen**

| Profile | Students | Questions | Classified (mean) | Classified (10th pct) | Reached 75% | Accuracy | False known | False unknown | Truly known | Held-out AUROC | Adaptive AUROC | Questions to 75% (median) | Stopped by |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| lateral-entrant | 300 | 29.9 | 70.0% | 57.6% | 30.0% | 85.8% | 1.5% | 8.6% | 36.6% | 0.77 | 0.54 | 24 | classified 12, question-limit 288 |
| strong | 300 | 30.0 | 62.3% | 51.7% | 5.7% | 83.6% | 1.1% | 9.3% | 62.0% | 0.80 | 0.56 | 25 | question-limit 299, classified 1 |
| weak-foundations | 300 | 29.1 | 75.9% | 64.5% | 57.3% | 86.1% | 1.4% | 9.2% | 27.2% | 0.76 | 0.54 | 22 | classified 51, question-limit 249 |
| careless | 300 | 29.1 | 76.9% | 67.2% | 60.0% | 79.2% | 1.2% | 15.0% | 37.0% | 0.64 | 0.53 | 21 | question-limit 248, classified 52 |
| all students | 1200 | 29.5 | 71.3% | 57.9% | 38.3% | 83.7% | 1.3% | 10.5% | 40.7% | 0.77 | 0.55 | 22 | classified 116, question-limit 1084 |

## What would reach 75.0%

The plan expected 20–30 questions to classify about 75% of the skills, and marked it an estimate to check by simulation first. On these simulated students it doesn't hold, and the levers measured here are:

- **More questions**: 20 questions → 37.3%, 30 questions → 50.1%, 40 questions → 60.3%, 50 questions → 68.6% (accuracy 88.5%, 88.0%, 87.7%, 87.7%). Two sittings of 25 would be one way to ask more.
- **A reviewed graph**: every edge at conf 0.9 and weight 1 gave 71.3% in 30 questions, at 83.7% accuracy.
- **The route priors already help**: flat 0.5 priors gave 41.9% at 85.0%, against 50.1% at 88.0% with them. Noisy priors classify more only by being wrong more (the priors table).
- **A stronger model**: the decayed, conf × weight-scaled spread is the limit. Exact inference over knowledge states (ALEKS's way), or undamped spread along reviewed essential edges, would carry one answer further; that is a change to the learner model (placementUpdate.ts, propagation.ts), not to the test, and isn't made here.
- **Not counting it as failure**: an uncertain skill isn't misplaced; the results screen can show it as "not placed yet", and the first tutor sessions probe it, since the model keeps learning from every answer.

## Chosen defaults

The propagation values are the learner model's (learnerParameters.ts `placementPropagation`, still the plan's 0.6 / 0.7 / 3 hops there); placement.ts keeps the tuned ones as `tunedPlacementPropagation`, and the bridge passes them to its LearnerModel. The level-1 budget isn't in the plan (the plan only says the test runs in two levels); its "plan" value is this module's starting point. The known/unknown thresholds (0.80/0.20), the guess and slip per item kind and the route priors were held at the plan's values: they define what "classified" means and what the model believes, so tuning them for this criterion would be circular.

| Parameter | Plan | This run's choice | In the code now | Where |
| --- | --- | --- | --- | --- |
| placement κ (`placementPropagation.kappa`) | 0.6 | 1 | 1 | placement.ts `tunedPlacementPropagation` |
| placement γ per hop | 0.7 | 1 | 1 | placement.ts `tunedPlacementPropagation` |
| placement hops | 3 | 3 | 3 | placement.ts `tunedPlacementPropagation` |
| shortlist (skills nearest 0.5) | 15 | 60 | 60 | placement.ts `defaultPlacementParameters` |
| selection | information-gain | classification-gain | classification-gain | placement.ts `defaultPlacementParameters` |
| level-1 (cluster) questions | 10 | 10 | 10 | placement.ts `defaultPlacementParameters` |
| stop at classified share | 0.85 | 0.85 | 0.85 | placement.ts `defaultPlacementParameters` |
| minimum expected gain (after question 15) | 0.05 | 0.05 | 0.05 | placement.ts `defaultPlacementParameters` |
| most questions (held-out included) | 30 | 30 | 30 | placement.ts `defaultPlacementParameters` |
| same strand in a row | 2 | 2 | 2 | placement.ts `defaultPlacementParameters` |

## Limitations

- **The students are synthetic.** The truth model (closure under the real essential edges, 2–3% flips, profile miss rates) is a guess at how real lateral entrants' knowledge is organized, and the tuned values fit it. The miss rates are not measured: no data on lateral entrants' maths exists (plan §4.6). Real students' states may be less structured, which would lower both the classified share and the accuracy; the pilot's held-out AUROC is the first real check.
- **The graphs are synthetic, or the real skills with synthetic edges.** The real graph's prerequisite edges, mappings or items weren't written yet, so its row tests the real skeleton's shape only. Re-run when graph:build has edges, units and items.
- **conf × weight decides the reach.** The real graph's edge confidences and weights are unknown until its edge passes and review are done; the reviewed-graph run brackets the range.
- **The model is the plan's factored one.** Each skill has its own probability and evidence spreads by the decayed rule, not by exact inference over knowledge states as ALEKS does; skills more than a few hops from any question stay near their prior, and the expected gain is a heuristic for the same reason.
- **Items are idealized**: every one is code-graded right or wrong (no partial credit), true guess and slip vary around the kind's values but nothing else is wrong with an item, and response times, fatigue across 30 questions and a break between two sittings aren't modelled.
- **One route.** Only the lateral-entry route was simulated; board-switch and catch-up students start from different priors and should be re-run when their routes exist.
- **Sampling error.** With the student counts above, differences of a point or two between settings are within noise; the coordinate search can also miss interactions between stages.
