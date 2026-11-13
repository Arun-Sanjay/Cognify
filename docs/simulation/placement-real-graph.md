# Placement test on the real graph v1

Generated 2026-11-13 by `node …/learner/simulator/realGraphCli.js --seed 20261113 --students 100 --out ../docs/simulation/placement-real-graph.md` (seed 20261113, graph `sha256:7dce2736600b…`, 1373 s). Every number below comes from that run; the Recommendation is the one part written by hand, and the command keeps it when it rewrites this file. The test is `bridge/src/learner/placement.ts`; the simulation is `bridge/src/learner/simulator/` (this run: `realGraphStudy.ts`, `tutorProbes.ts`); the earlier tuning on synthetic graphs, which chose the code's defaults, is [placement-tuning.md](placement-tuning.md). Plan §6.2 "The placement test", §9 Phase 3, §10 "Before any students".

## Summary

The graph is now real: 404 skills, 844 merged edges (749 at conf 0.9), the 4 lateral-entry routes built from curriculum units, and 1,770 code-checked items, with nothing filled in. The students are still synthetic: 100 of each of the 4 profiles on each route, 1,600 in all, the same students under every option. Pooled over the four routes:

- **a. as is (30 questions)**: 53.2% of the in-scope skills classified in 30.0 answers, 92.0% of them correctly (weakest profile 91.6%); false known 2.2%, false unknown 2.1% of the scope; held-out AUROC 0.77; 0.0% of students passed 75%.
- **b. 40 questions**: 63.6% of the in-scope skills classified in 40.0 answers, 91.8% of them correctly (weakest profile 91.4%); false known 2.8%, false unknown 2.4% of the scope; held-out AUROC 0.77; 0.0% of students passed 75%.
- **c. two sittings of 25**: 71.7% of the in-scope skills classified in 50.0 answers, 91.7% of them correctly (weakest profile 91.3%); false known 3.2%, false unknown 2.7% of the scope; held-out AUROC 0.78; 13.9% of students passed 75%.
- **d. 30 + first session (10 probes)**: 59.4% of the in-scope skills classified in 40.0 answers, 92.0% of them correctly (weakest profile 91.6%); false known 2.5%, false unknown 2.3% of the scope; held-out AUROC 0.77; 0.0% of students passed 75%.
- **e. agreed edges trusted (weight 1)**: 75.3% of the in-scope skills classified in 29.9 answers, 89.7% of them correctly (weakest profile 89.0%); false known 2.9%, false unknown 4.8% of the scope; held-out AUROC 0.76; 51.3% of students passed 75%.

**Acceptance** (plan §9 Phase 3: at least 75.0% of in-scope skills classified in 30 questions or fewer, accuracy aimed at 85.0%): **not met** as the app runs today (52.9%–53.6% by profile), with accuracy above the aim on every profile.
None of the five options reaches 75% on every profile at 85% accuracy.

<!-- recommendation:start (written by hand; realGraphCli.ts keeps this block when it rewrites the file) -->
## Recommendation

Written by hand from this run (graph `sha256:7dce2736…`, seed 20261113); revise it if the numbers change. The defaults in code are unchanged: this is advice for the lead.

**Ship option a, 30 questions in one sitting, as the default.** No option clears the acceptance line, and the ones that add answers buy a point of the scope or less for each one: 63.6% with 40 questions, 71.7% with two sittings of 25, 59.4% after the first session's ten probes. Twenty more questions before any teaching is a lot to ask of a student who came for help, and the plan budgets 20–30. What the test does classify, it gets right: 92.0% accuracy against the 85% aim, about 2% of the scope wrongly called known, and a held-out AUROC of 0.77. The skills it leaves uncertain aren't misplaced. They show as "not placed yet", and the model keeps placing them from every tutor answer: option d adds 6 points in the first session at the same accuracy. A second sitting is safe to offer as an opt-in, because two sittings of 25 gave exactly the same result as 50 questions in one go, student for student.

**What reaches 75% is how far each answer travels, not how many answers there are.**
- **Faculty confirmation of the agreed edges (option e)** would give 75.3% in 30 questions at 89.7% accuracy (77.0% at 92.3% if the review finds every agreed edge real). The strong profile still falls short at 70.5%. This waits for the faculty review. In this simulation, trusting the graph is partly rewarded by construction, because the students' knowledge is drawn from the same edges; only faculty marking the edges makes that trust earned for real students.
- **A 5-hop limit instead of 3** (report only, outside the brief) gives 62.3% in 30 questions at 91.8%, with no extra questions and no accuracy cost on a graph 26 skills deep. With two sittings it reaches 78.9%. With the agreed edges trusted it reaches 83.9%, and the test stops after about 22 answers. This is a learner-model parameter (`tunedPlacementPropagation` in placement.ts), so it is the lead's call. Re-run the tuning stages on the real graph before changing it, since the current values were tuned on synthetic graphs nine skills deep.
- **Also to settle:** whether the learner model's goal and prior rules or the graph build's are the intended ones (see Method). The build counts intro-only destination skills as goals and origin-intro skills as taught; the app does neither.

**How to word the acceptance result in the report.** Suggested text:

> Phase 3's acceptance line, at least 75% of the in-scope skills classified in 30 questions or fewer on simulated students, is **not met** on the real v1 graph. With the shipped settings, the 30-question placement classified 53% of the 310–331 in-scope skills (52.9–53.6% across the four student profiles and 51.7–54.5% across the four lateral-entry routes; 1,600 simulated students). Of the skills it classified, 92% were right (aim 85%), and it predicted the held-out question with an AUROC of 0.77. More questions narrowed the gap without closing it: 64% with 40 questions, 72% with 50 over two sittings, and 59% after the first tutor session's ten probes. The plan's 75% estimate comes from ALEKS, which infers over whole knowledge states; Cognify's per-skill model lets each answer settle about six skills, so 30 answers settle about half of a 330-skill scope. Trusting the prerequisite edges that two independent passes agreed on reached 75% on average in 30 questions (70.5% for the strongest students) at 90% accuracy, which makes the faculty edge review the route to the target. The simulated students' knowledge is built from the same graph, and real students' knowledge is less orderly, so these figures are probably optimistic; the pilot's held-out AUROC will be the first real measure.
<!-- recommendation:end -->

## Method

### What is real now

`graph/build/graph.json` (`sha256:7dce2736600b0e9e28351e07d3f5c31fde32de1dc5e54de74d0331b7fabb42ef`): 404 skills, 844 prerequisite edges after pass a, b and c were merged (749 at conf 0.9, agreed by two passes; the rest conf 0.5), 408 curriculum units, 9 routes and 1,813 items, of which 1,770 are placement items (code-checked, not `worked`, not waiting for review). The simulator reads it through the learner's own adapter (`learner/graphAdapter.ts`), the same way the bridge does, and fills nothing in: it refuses a graph that is missing edges, a route or items.

Each lateral route, as the learner model sees it (goals: what the destination covers at core or extended depth; scope: the goals and all their ancestors; priors from `learner/priors.ts`: 0.75 taught by the origin at core depth or deeper, 0.30 a route gap, 0.50 otherwise). Mean edge factor is conf × weight averaged over the edges inside the scope: the share of an answer's log-odds one hop passes on (before κ); with the tuned κ 1 and γ 1, a skill three hops away gets about its cube.

| Route | Goals | Scope | Priors 0.75 / 0.30 / 0.50 | Clusters | Askable | Depth | Mean edge factor | … with agreed edges at weight 1 |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| lateral-c20-rvce | 115 | 310 | 81 / 112 / 117 | 96 | 310 | 26 | 0.50 | 0.82 |
| lateral-c20-vtu | 135 | 331 | 79 / 134 / 118 | 96 | 331 | 26 | 0.50 | 0.81 |
| lateral-c25-rvce | 115 | 310 | 91 / 114 / 105 | 96 | 310 | 26 | 0.50 | 0.82 |
| lateral-c25-vtu | 135 | 331 | 92 / 135 / 104 | 96 | 331 | 26 | 0.50 | 0.81 |
| synthetic graph 3 (earlier tuning) | 88 | 285 | — | 97 | 270 | 9 | 0.61 | — |

The goals and priors above are the learner model's (graphAdapter.ts, priors.ts), which the app uses. They differ from the route table the graph build writes into graph.json (`destinationSkills`, `priors`, bridge/src/graph/routePriors.ts; the numbers in docs/graph/graph-v1-statistics.md): the build counts a destination skill covered only at intro depth as a goal (4–8 per route) and gives 0.75 to a skill the origin covers at any depth, intro included, where the learner model asks for core depth and gives 0.50 (13–18 skills per route). Per route: lateral-c20-rvce 119 goals and 310 in scope against 115 and 310, 13 priors different; lateral-c20-vtu 143 goals and 333 in scope against 135 and 331, 13 priors different; lateral-c25-rvce 119 goals and 310 in scope against 115 and 310, 18 priors different; lateral-c25-vtu 143 goals and 333 in scope against 135 and 331, 17 priors different. The simulation follows the learner model, as the app does.

### What is still synthetic: the students

The students are the earlier report's (syntheticStudents.ts), now on the real graph and the real routes. A student's true knowledge is closed under the essential prerequisites, each essential edge real with probability equal to its conf (drawn once for the graph, so every route and option shares one true structure), then 2–3% of skills are flipped. Misses depend on the profile and on what the real route says about the skill (taught by the diploma, only introduced, a class 11–12 topic the diploma skipped, first-year BE). Each item has its own true guess and slip around its kind's values (an MCQ with three choices around 1/3), and the model only knows the kind's values.

| Profile | Who | Missed: foundation / diploma-taught / diploma-introduced / skipped class 11–12 / BE | Slip × | "I don't know" when unknown |
| --- | --- | --- | ---: | ---: |
| lateral-entrant | Typical lateral entrant: diploma topics and school foundations mostly known, the class 11–12 topics the diploma skipped mostly not, first-year BE not yet studied. | 0.06 / 0.08 / 0.5 / 0.75 / 0.85 | 1 | 0.35 |
| strong | Strong lateral entrant: nearly every foundation and diploma topic known, many of the skipped class 11–12 topics self-studied, some first-year BE already. | 0.01 / 0.02 / 0.15 / 0.3 / 0.5 | 0.8 | 0.3 |
| weak-foundations | Lateral entrant with weak foundations: two class-8 clusters never learned (and everything that needs them), more scattered foundation gaps. | 0.12 / 0.15 / 0.5 / 0.75 / 0.85; 2 class-8 clusters wiped out | 1.2 | 0.45 |
| careless | Typical lateral entrant's knowledge, but careless: slips 2.5× as often as the item's usual rate and rarely says "I don't know". | 0.06 / 0.08 / 0.5 / 0.75 / 0.85 | 2.5 | 0.1 |

### The options

- **a. as is (30 questions)**: The app's placement as it runs today: the code's tuned defaults, 30 questions with the held-out one.
- **b. 40 questions**: The same test with a 40-question limit.
- **c. two sittings of 25**: 50 questions in two sittings: after 25 answers the progress is saved, the probabilities are rebuilt from the saved answers as the learner model replays them, and the test resumes.
- **d. 30 + first session (10 probes)**: The 30-question placement, then 10 more answers in the first tutor session, chosen by the model (expected skills newly classified) and applied with the tutoring update the app uses for probes.
- **e. agreed edges trusted (weight 1)**: 30 questions, with every conf 0.9 edge (agreed by two passes) at weight 1 in the model; the students are unchanged.

Every option starts from the code's defaults, which the bridge uses (learningRuntime.ts: `learnerModelParameters(tunedPlacementModelOverrides)`; `defaultPlacementParameters`): placement κ 1, γ 1, 3 hops; a 60-skill shortlist; selection by expected skills newly classified; 10 cluster questions first; stop at 85% classified or under 0.05 bits after question 15; at most 2 in a row from one strand; one held-out question. Option d's probes use the tutoring update with the model's tutoring values (κ 0.4, γ 0.7, 3 hops, inferred values kept in [0.10, 0.90], no learning step) and are chosen from the same 60-skill shortlist by the same expected-gain rule, scored with that update; the held-out skill is never probed, and its answer is scored against the model's prediction after the session. Option e changes only the model's graph: the students and their answers are the ones every other option meets.

**Measures**, per student against the true state, then averaged per profile: classified share (known or unknown, of the scope); accuracy (of the classified skills, the share right); false known and false unknown (of the scope); answers used; whether the student passed 75%. Per profile, pooled: held-out AUROC (the held-out prediction against its answer, plan §10's placement validity). Students per profile: 400 pooled over the routes, 100 per route.

## Results

### All four routes

1,600 students per option. False known and false unknown are shares of the scope; accuracy is of the classified skills.

| Option | Answers | Classified | Classified (10th pct) | Passed 75% | Accuracy | Worst profile accuracy | False known | False unknown | Held-out AUROC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a. as is (30 questions) | 30.0 | 53.2% | 49.0% | 0.0% | 92.0% | 91.6% | 2.2% | 2.1% | 0.77 |
| b. 40 questions | 40.0 | 63.6% | 60.0% | 0.0% | 91.8% | 91.4% | 2.8% | 2.4% | 0.77 |
| c. two sittings of 25 | 50.0 | 71.7% | 68.0% | 13.9% | 91.7% | 91.3% | 3.2% | 2.7% | 0.78 |
| d. 30 + first session (10 probes) | 40.0 | 59.4% | 55.5% | 0.0% | 92.0% | 91.6% | 2.5% | 2.3% | 0.77 |
| e. agreed edges trusted (weight 1) | 29.9 | 75.3% | 68.0% | 51.3% | 89.7% | 89.0% | 2.9% | 4.8% | 0.76 |

### By profile

Pooled over the four routes: 400 students per profile, so 400 held-out answers behind each AUROC. "Truly known" is the share of the scope the students really know (the same under every option except the bracket below).

| Profile | Option | Answers | Classified | Passed 75% | Accuracy | False known | False unknown | Held-out AUROC | Truly known |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| lateral-entrant | a. as is (30 questions) | 30.0 | 52.9% | 0.0% | 92.8% | 2.0% | 1.8% | 0.75 | 20.4% |
| lateral-entrant | b. 40 questions | 40.0 | 63.1% | 0.0% | 92.7% | 2.6% | 2.1% | 0.76 | 20.4% |
| lateral-entrant | c. two sittings of 25 | 50.0 | 71.3% | 9.3% | 92.5% | 3.0% | 2.3% | 0.77 | 20.4% |
| lateral-entrant | d. 30 + first session (10 probes) | 40.0 | 59.0% | 0.0% | 92.8% | 2.3% | 1.9% | 0.75 | 20.4% |
| lateral-entrant | e. agreed edges trusted (weight 1) | 30.0 | 75.1% | 47.5% | 90.7% | 3.0% | 4.0% | 0.76 | 20.4% |
| strong | a. as is (30 questions) | 30.0 | 53.6% | 0.0% | 91.8% | 2.0% | 2.4% | 0.82 | 37.3% |
| strong | b. 40 questions | 40.0 | 64.0% | 0.0% | 91.4% | 2.6% | 2.9% | 0.84 | 37.3% |
| strong | c. two sittings of 25 | 50.0 | 72.5% | 23.8% | 91.5% | 3.0% | 3.2% | 0.84 | 37.3% |
| strong | d. 30 + first session (10 probes) | 40.0 | 60.2% | 0.0% | 91.6% | 2.4% | 2.6% | 0.83 | 37.3% |
| strong | e. agreed edges trusted (weight 1) | 30.0 | 70.5% | 16.0% | 89.0% | 2.6% | 5.2% | 0.82 | 37.3% |
| weak-foundations | a. as is (30 questions) | 30.0 | 52.9% | 0.0% | 91.6% | 2.5% | 1.9% | 0.67 | 14.1% |
| weak-foundations | b. 40 questions | 40.0 | 63.3% | 0.0% | 91.4% | 3.2% | 2.2% | 0.69 | 14.1% |
| weak-foundations | c. two sittings of 25 | 50.0 | 70.9% | 8.0% | 91.3% | 3.7% | 2.5% | 0.70 | 14.1% |
| weak-foundations | d. 30 + first session (10 probes) | 40.0 | 58.7% | 0.0% | 91.7% | 2.8% | 2.1% | 0.68 | 14.1% |
| weak-foundations | e. agreed edges trusted (weight 1) | 29.9 | 77.6% | 69.3% | 90.1% | 3.5% | 4.1% | 0.66 | 14.1% |
| careless | a. as is (30 questions) | 30.0 | 53.4% | 0.0% | 92.0% | 2.1% | 2.2% | 0.78 | 20.6% |
| careless | b. 40 questions | 40.0 | 63.8% | 0.0% | 91.6% | 2.7% | 2.6% | 0.77 | 20.6% |
| careless | c. two sittings of 25 | 50.0 | 72.0% | 14.5% | 91.3% | 3.2% | 3.0% | 0.77 | 20.6% |
| careless | d. 30 + first session (10 probes) | 40.0 | 59.5% | 0.0% | 91.7% | 2.4% | 2.5% | 0.78 | 20.6% |
| careless | e. agreed edges trusted (weight 1) | 29.9 | 78.2% | 72.5% | 89.0% | 2.7% | 6.0% | 0.74 | 20.6% |

### By route

All profiles, 400 students per route. With 400 held-out answers per route, an AUROC differs by a few hundredths from noise alone.

| Route | Option | Classified | Classified, by profile | Accuracy | Worst profile accuracy | False known | False unknown | Held-out AUROC |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| lateral-c20-rvce | a. as is (30 questions) | 53.0% | 52.3%–53.9% | 92.0% | 91.1% | 2.2% | 2.0% | 0.79 |
| lateral-c20-rvce | b. 40 questions | 63.7% | 63.2%–64.2% | 91.8% | 90.9% | 2.8% | 2.4% | 0.80 |
| lateral-c20-rvce | c. two sittings of 25 | 71.9% | 71.4%–72.9% | 91.7% | 91.0% | 3.3% | 2.7% | 0.80 |
| lateral-c20-rvce | d. 30 + first session (10 probes) | 59.6% | 58.9%–60.6% | 91.9% | 91.3% | 2.6% | 2.3% | 0.79 |
| lateral-c20-rvce | e. agreed edges trusted (weight 1) | 74.5% | 70.8%–77.1% | 89.8% | 89.0% | 3.2% | 4.4% | 0.78 |
| lateral-c20-vtu | a. as is (30 questions) | 53.5% | 53.2%–53.6% | 92.5% | 92.0% | 1.9% | 2.1% | 0.73 |
| lateral-c20-vtu | b. 40 questions | 63.7% | 63.2%–64.1% | 92.0% | 91.7% | 2.6% | 2.5% | 0.74 |
| lateral-c20-vtu | c. two sittings of 25 | 72.2% | 71.9%–72.7% | 92.0% | 91.5% | 3.0% | 2.8% | 0.75 |
| lateral-c20-vtu | d. 30 + first session (10 probes) | 59.3% | 59.1%–59.6% | 92.4% | 91.8% | 2.2% | 2.3% | 0.73 |
| lateral-c20-vtu | e. agreed edges trusted (weight 1) | 77.2% | 71.9%–80.4% | 90.2% | 89.4% | 2.6% | 4.9% | 0.75 |
| lateral-c25-rvce | a. as is (30 questions) | 51.7% | 50.0%–53.8% | 91.6% | 91.2% | 2.4% | 1.9% | 0.78 |
| lateral-c25-rvce | b. 40 questions | 62.3% | 61.1%–64.1% | 91.4% | 91.2% | 3.0% | 2.4% | 0.79 |
| lateral-c25-rvce | c. two sittings of 25 | 70.4% | 68.8%–72.5% | 91.4% | 91.0% | 3.4% | 2.7% | 0.80 |
| lateral-c25-rvce | d. 30 + first session (10 probes) | 58.1% | 56.0%–60.8% | 91.6% | 91.4% | 2.7% | 2.1% | 0.78 |
| lateral-c25-rvce | e. agreed edges trusted (weight 1) | 74.0% | 69.3%–76.5% | 89.0% | 88.1% | 3.2% | 5.0% | 0.77 |
| lateral-c25-vtu | a. as is (30 questions) | 54.5% | 53.5%–55.6% | 92.1% | 91.7% | 2.1% | 2.2% | 0.77 |
| lateral-c25-vtu | b. 40 questions | 64.5% | 63.9%–65.3% | 91.8% | 91.3% | 2.8% | 2.5% | 0.78 |
| lateral-c25-vtu | c. two sittings of 25 | 72.2% | 71.7%–73.2% | 91.6% | 91.3% | 3.2% | 2.8% | 0.78 |
| lateral-c25-vtu | d. 30 + first session (10 probes) | 60.5% | 60.0%–61.4% | 92.0% | 91.6% | 2.5% | 2.4% | 0.78 |
| lateral-c25-vtu | e. agreed edges trusted (weight 1) | 75.7% | 69.9%–78.7% | 89.9% | 88.8% | 2.8% | 4.9% | 0.75 |

### Where the unclassified skills are

Of the scope skills with each prior, the share classified at the end (all routes and profiles pooled).

| Option | Taught by the diploma (0.75) | Route gap (0.30) | Other (0.50) |
| --- | ---: | ---: | ---: |
| a. as is (30 questions) | 31.0% | 71.8% | 49.7% |
| b. 40 questions | 39.7% | 82.2% | 61.2% |
| c. two sittings of 25 | 51.2% | 87.0% | 70.4% |
| d. 30 + first session (10 probes) | 37.0% | 77.5% | 56.5% |
| e. agreed edges trusted (weight 1) | 55.1% | 85.2% | 80.1% |

The route gaps (mostly first-year BE goals these students haven't studied) are settled faster than the skills the diploma taught. A wrong answer pushes down everything that stands on the skill, and in this scope that is a lot; a taught skill starts at 0.75, just under the known line, and only a right answer on something that stands on it raises it, so it waits for a question near it.

### Option e, bracketed: the review finds every agreed edge real

Option e keeps the students, so about one in ten agreed essential edges is still not a real prerequisite while the model trusts it fully; that is the cautious reading. The other end: the faculty review confirms every agreed edge (in the students' true structure every conf 0.9 essential edge is then real, the conf 0.5 ones still real half the time). The same students' misses, on that structure, under the code's defaults and under option e:

| Option | Answers | Classified | Classified (10th pct) | Passed 75% | Accuracy | Worst profile accuracy | False known | False unknown | Held-out AUROC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a. as is (30 questions), every agreed edge real | 30.0 | 53.6% | 49.7% | 0.0% | 94.2% | 93.2% | 1.6% | 1.5% | 0.78 |
| e. agreed edges trusted (weight 1), every agreed edge real | 29.8 | 77.0% | 69.0% | 62.4% | 92.3% | 90.5% | 2.1% | 3.9% | 0.78 |

### Outside the five options: evidence spreading 5 hops (report only)

The code's κ 1, γ 1 and 3 hops were tuned on synthetic graphs nine skills deep, where 5 hops pushed the careless student's accuracy under 85%. The real graph's chains are far longer and its accuracy has room above the aim, so the hop limit was tried again here, on the same students. The code keeps 3 hops; this changes the learner model's parameters (`placementPropagation.maxHops`, passed by the bridge through `tunedPlacementModelOverrides`), which is the lead's call.

| Option | Answers | Classified | Classified (10th pct) | Passed 75% | Accuracy | Worst profile accuracy | False known | False unknown | Held-out AUROC |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| a. as is (30 questions) | 30.0 | 53.2% | 49.0% | 0.0% | 92.0% | 91.6% | 2.2% | 2.1% | 0.77 |
| a. as is (30 questions), 5 hops | 30.0 | 62.3% | 57.1% | 0.6% | 91.8% | 91.2% | 2.6% | 2.5% | 0.78 |
| c. two sittings of 25 | 50.0 | 71.7% | 68.0% | 13.9% | 91.7% | 91.3% | 3.2% | 2.7% | 0.78 |
| c. two sittings of 25, 5 hops | 49.7 | 78.9% | 73.9% | 83.9% | 91.6% | 91.1% | 3.4% | 3.2% | 0.80 |
| e. agreed edges trusted (weight 1) | 29.9 | 75.3% | 68.0% | 51.3% | 89.7% | 89.0% | 2.9% | 4.8% | 0.76 |
| e. agreed edges trusted (weight 1), 5 hops | 22.3 | 83.9% | 78.1% | 95.7% | 89.4% | 87.6% | 1.6% | 7.4% | 0.77 |

### Checks

- **Two sittings against one**: option c (saved after 25 answers, probabilities rebuilt from the saved answers, resumed) against the same 50 questions in one sitting: identical for all 1,600 students (one sitting: 71.7% classified, 91.7% accurate). The model has no notion of time, so a break changes nothing; forgetting or fatigue between sittings isn't simulated.
- **Nothing filled in**: every route's goals, priors, edges and items come from graph.json (the adapter ran with filling off).
- **Same students everywhere**: every option meets the same 1,600 students giving the same answer to the same item (common random numbers), so differences between options are the options.

## Compared with the synthetic graphs

The earlier report ran the same defaults on synthetic graphs (51.2% classified at 87.7% accuracy on its evaluation graphs; 71.3% at 83.7% with every edge reviewed). The real graph is shaped differently in the ways that matter for how far one answer reaches: its prerequisite chains are about 26 skills deep against 9, and an edge passes on less (mean conf × weight 0.50 inside the scope, against 0.61 on synthetic graph 3), because most edges carry a weight well under 1 (mean 0.57).

On the real graph the test as it runs classified 53.2% at 92.0% accuracy. The students truly know little of this scope (lateral-entrant 20.4%, strong 37.3%, weak-foundations 14.1%, careless 20.6%): 40.0–40.8% of it is first-year BE, and the graph's long chains make the closure strict. A mostly-unknown scope is easier to settle, because wrong answers spread to everything above them; the earlier report's synthetic students knew more (44.3% of their scope on average).

## Limitations

- **The students are synthetic.** Their miss rates by route category are guesses, not measurements (plan §4.6: there is no data on lateral entrants' maths). The truth is closed under the real essential edges, and on a graph this deep that makes knowledge fragile: one missed early skill takes out a long chain above it, which is why the typical lateral entrant truly knows only about a fifth of the scope here. Real students know things out of order more often than 2–3%, which would lower both the classified share and the accuracy. The pilot's held-out AUROC is the first real check.
- **conf is read as the chance an edge is real.** The truth draws each essential edge real with probability conf, so the merge's 0.9 and 0.5 are taken at face value; helpful edges never constrain the truth. Until faculty mark the gold sample (docs/graph/faculty-review-sample.md), nobody knows how right the graph's edges are.
- **Option d is an optimistic stand-in for the first session.** The real tutor probes only after a student fails a skill twice, and probes the weakest prerequisite of that skill (mastery.ts `choosePrerequisiteProbe`); here the model picks the 10 most useful items anywhere in the scope. Teaching in the session (and the learning it causes) isn't simulated, so nothing is learned between answers.
- **Option e changes only the model's trust.** It sets weight 1 on every conf 0.9 edge, helpful ones included, while the students keep their structure; the bracket above shows the other end. Faculty review would also delete some edges and change some strengths, which neither run models.
- **Items are idealized.** Every placement item is graded right or wrong by code, true guess and slip vary around the kind's values and nothing else is wrong with an item; response time, fatigue over 30–50 questions and a break between sittings aren't modelled.
- **Defaults were tuned on synthetic graphs.** κ, γ, hops, shortlist and selection were chosen there (placement-tuning.md) and not re-tuned on this graph; this run measures them, and the options, as they are.
- **Sampling error.** With these numbers of students, differences of about a point between options are within noise; AUROCs per route move by a few hundredths.
