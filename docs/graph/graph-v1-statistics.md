# Knowledge graph v1: statistics

These are the figures for the course report on Cognify's knowledge graph v1, the lateral-entry route of plan §4.2. The board-switch routes run on the same skills, so they're counted too. They describe the compiled graph in `graph/build/` after the third edge pass, content hash `sha256:7dce2736600b…`, built on 2026-11-13. They were computed with the pipeline's own loader and validator, the code behind `npm run graph:check`, so they match what graph:check and the app see. How to check the headline numbers yourself is at the end.

## Headline

| | |
|---|---|
| Skills | **404** (no stubs) in 104 clusters and 30 strands; 1,093 misconceptions |
| Items | **1,813**: 1,787 with an answer proven by code, 26 manual (1.4%) |
| Prerequisite edges | **844** after transitive reduction (1,088 proposed pairs, 244 implied by longer chains and dropped) |
| conf 0.9: two or more passes agree | **749** (88.7%) |
| conf 0.5: one pass of three | **95** (11.3%) |
| Essential / helpful | 646 / 198 |
| Pass a and pass b agree | 630 of 1,088 proposed pairs (0.579); **608 of 844 edges after reduction (0.720)** |
| Pass c (blind third vote on the 236 disputed edges) | said yes to **141 (59.7%)** |
| Prerequisites per skill | mean 2.09, median 2, most 5; never more than 4 essential |
| Depth | **25 edges**, a chain of 26 skills from class 5 fractions to solving an ODE by Laplace transform |
| Every goal reaches the foundations | **yes**: all 232 goal skills of the 9 routes, and all 404 skills, trace back only to the 6 foundation roots |
| Curricula | 13 frameworks, 408 mapped units, 9 routes |

## Skills

| Band | Skills | Plan §4.1 estimate for the full spine |
|---|---|---|
| Classes 5–8 | 35 | 140–170 |
| Classes 9–10 | 49 | 150–180 |
| Classes 11–12 | 154 | 200–240 |
| BE semesters 1–2 | 166 | 100–130 |
| **Total** | **404** | 600–750 (v1 target 300–400) |

v1 is a vertical slice, not the full spine. It is full depth where the lateral route needs it, in classes 11–12 and the first year, and thin below class 9: the foundations hold only what later skills rest on. It's slightly over the v1 target of 300–400. The BE band is above the plan's full-spine estimate because its goals are the union of two universities' first years (VTU and RVCE) plus their Additional Mathematics courses.

- **By file:** algebra 71, calculus 70, engineering 74, foundations 74, geometry 63, trigonometry 52.
- **By kind:** 338 procedures, 41 concepts, 25 representations.
- **Clusters:** 104, with 2–7 skills each (median 4). **Strands:** 30; the largest are LA (30), NUM (23), ODE (22), NM (22), INT (21).
- **Gateway skills** (hubs that need p ≥ 0.98 for mastery): 65. **Diploma-only:** 6. **Tagged foundation-root:** 7.
- **Misconceptions:** 1,093, 2.7 per skill, each with a remediation, in our own words.

## Items

1,813 items, 3–5 code-checked items per skill (mean 4.42). Every non-manual item passes its check: the CAS proves the answer right and, for mcqs, every distractor wrong. Difficulty 1 / 2 / 3: 487 / 915 / 411.

| Kind | Items | | Verify type | Items | of which as an mcq's check |
|---|---|---|---|---|---|
| numeric | 659 | | evaluate | 722 | 223 |
| mcq | 515 | | solutions | 251 | 42 |
| expression | 328 | | equivalent | 179 | 54 |
| solutions | 183 | | matrix | 133 | 40 |
| matrix | 62 | | ode | 100 | 21 |
| interval | 39 | | derivative | 75 | 28 |
| worked | 27 | | limit | 59 | 23 |
|  |  | | interval | 50 | 11 |
|  |  | | antiderivative | 50 | 15 |
|  |  | | definite_integral | 50 | 15 |
|  |  | | substitute | 48 | 8 |
|  |  | | laplace | 36 | 9 |
|  |  | | manual | 26 |  |
|  |  | | inverse_laplace | 18 | 5 |
|  |  | | taylor | 14 | 3 |
|  |  | | pde | 2 | 2 |

The verify-type column counts each mcq under the check its choices are run through, so it adds up to 1,813. 515 items are mcqs (28.4%). 27 complex-number items also check the *form* of the answer (cartesian, polar or exponential).

**Manual share: 26 of 1,813 (1.4%)**, against the ceiling of 10% per file (algebra 9 of 321, calculus 3 of 332, engineering 6 of 301, foundations 3 of 348, geometry 4 of 267, trigonometry 1 of 244). They are proofs, sketches and conceptual mcqs, flagged `needsReview` for faculty.

## Edges

### How they were made

Plan §4.4 step 4 asks for 2–3 independent passes that propose direct prerequisites only, with a rationale for each. Edges found by two or more passes get conf 0.9, and edges found once get 0.5.

| Pass | Who | Proposals | Essential / helpful |
|---|---|---|---|
| a | the skill authors, inside each skill (`requires:`) | 818 | 604 / 214 |
| b | a second, independent pass that didn't see pass a (`edges-pass-b/`) | 900 | 690 / 210 |
| c | two blind judges, one vote on each *disputed* edge (`edges-pass-c/`) | 141 yes votes on 236 | 6 / 135 |

A *disputed* edge is one that only pass a or only pass b proposed and that survived the transitive reduction. Pass c judged the 236 of them blind. The judges saw only each pair's ids, names, grades and descriptions, in a fixed shuffled order, and nothing about which pass proposed the pair, its strength or its rationale. They wrote only the edges they accepted. **All three passes are a language model** (separate agents, separate instructions), so agreement between them measures consistency, not correctness. Only the faculty review below can measure correctness.

The compiler merges every pass's proposals into one edge per pair: conf 0.9 for two or more passes and 0.5 for one, the strongest strength any pass gave, and the mean weight. It keeps every rationale. Then it removes every edge a longer chain already implies (the transitive reduction).

### Strength and conf

| | conf 0.9 | conf 0.5 | All |
|---|---|---|---|
| essential | 626 | 20 | 646 |
| helpful | 123 | 75 | 198 |
| **All** | **749** | **95** | **844** |

| Passes behind the edge | Edges | conf | Essential | Helpful |
|---|---|---|---|---|
| a + b | 608 | 0.9 | 550 | 58 |
| b + c | 92 | 0.9 | 49 | 43 |
| a + c | 49 | 0.9 | 27 | 22 |
| a only (c said no) | 60 | 0.5 | 13 | 47 |
| b only (c said no) | 35 | 0.5 | 7 | 28 |

No edge has all three passes, because pass c voted only on the edges a and b disagreed on. **The 95 conf 0.5 edges are one pass in three**: pass c voted against each of them. The merge rule keeps them, at half weight in the learner model, and they are the first thing the faculty review checks. The mean weight of an edge is 0.58 (median 0.55). The 244 implied pairs the reduction dropped came from pass b alone (143), pass a alone (79) and both (22).

### Agreement between pass a and pass b

| | Before reduction | After reduction |
|---|---|---|
| Both a and b | 630 | 608 |
| a only | 188 | 109 |
| b only | 270 | 127 |
| Either | 1,088 | 844 |
| **Agreement, both / either (Jaccard)** | **0.579** | **0.720** |
| 2 × both / (a + b) (Dice, or F1 of one pass against the other) | 0.733 | 0.837 |
| Share of pass a's edges that b also proposed | 77% | 84.8% |
| Share of pass b's edges that a also proposed | 70% | 82.7% |

The reduction raises agreement because many disagreements weren't really disagreements. One pass named a grandparent (A needs C) where the other named the parent (A needs B, B needs C), and the reduction removes the implied link. For comparison, Yang et al. (2024) report an F1 of about 0.8 for GPT-4 recovering prerequisite links between NLP concepts (plan §4.4). Theirs is measured against human labels, though, and our 0.84 is one model pass against another, so the two numbers aren't the same measure.

**On strength**, the 608 edges both passes proposed: both essential 465, both helpful 58, split 85. That is 86.0% agreement, **Cohen's κ = 0.49** (moderate). The passes agree on *whether* an edge exists far more than on *how strong* it is. Because the merge keeps the strongest strength, 155 of the 646 essential edges have at least one pass that called them helpful. This matters for the plan's target of 0.9 precision on essential edges.

### Pass c

| | Disputed | Yes | Yes rate |
|---|---|---|---|
| **All** | 236 | 141 | **59.7%** |
| Set 1 (foundations, algebra, trigonometry) | 96 | 56 | 58.3% |
| Set 2 (geometry, calculus, engineering) | 140 | 85 | 60.7% |
| foundations | 25 | 16 | 64% |
| algebra | 32 | 20 | 62.5% |
| trigonometry | 39 | 20 | 51.3% |
| geometry | 44 | 30 | 68.2% |
| calculus | 36 | 24 | 66.7% |
| engineering | 60 | 31 | 51.7% |
| proposed only by pass a | 109 | 49 | 45% |
| proposed only by pass b | 127 | 92 | 72.4% |
| the proposing pass said essential | 96 | 76 | 79.2% |
| the proposing pass said helpful | 140 | 65 | 46.4% |

- Pass c sided with pass b far more often than with pass a (72.4% against 45%), and with edges their proposer called essential far more often than with helpful ones (79.2% against 46.4%). A one-pass essential edge is usually a real prerequisite the other pass missed. A one-pass helpful edge is a coin toss.
- Pass c called 135 of its 141 yes votes helpful. Its 6 essential votes all fell on edges the proposing pass had already called essential. Because the merge keeps the strongest strength, **pass c changed no edge's strength, only conf**.
- After pass c, 749 of the 844 edges (88.7%) have two passes behind them, up from 608 (72.0%).
- The vote made no new errors: no cycles, and no skill over 4 essential prerequisites. The limit applies after the reduction. Two skills have 6 essential proposals before it, but at most 4 survive it. No source file needed changing.
- **Pass c on the 12 relates-and-requires warnings**, the pairs pass a called alternatives while pass b gave an order. The 12 warnings fall on 8 pairs (some pairs list relates_to on both skills). Pass c confirmed the order of 5 and rejected 3. See *Uncertain edges* below.

### Where the edges run

- **Grade gap** (dependent's grade − prerequisite's): 0 for 394 edges (46.7%), 1 for 197, 2 for 153, 3 for 60, 4 for 17 and 5 or more for 23. **No edge runs backwards** (a prerequisite from a later grade), the plan's curriculum-order check (§4.4 step 5).
- **Across strands:** 403 edges (47.7%) join two strands, and 279 join two author files. The graph is one spine, not six separate trees.
- **relatesTo** (alternatives with no order): 85 pairs.

## Structure

### Prerequisites per skill

| Direct prerequisites | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Skills | 6 | 92 | 188 | 99 | 16 | 3 |
| …of them essential | 11 | 180 | 175 | 36 | 2 | 0 |

Mean 2.09 direct prerequisites per skill, 1.6 of them essential. The plan's limit is about 4 (§4.4 step 6). Three skills have 5 (`ODE.VARIABLE.OSCILLATIONS`, `CG.CONIC.REGIONS`, `VCAL.INT.LINE`), but never more than 4 essential. The plan's full-spine estimate of 1,000–1,600 edges for 600–750 skills is 1.3–2.7 per skill; v1 has 2.09. For scale, the US Common Core coherence map has 757 links across all of K–12.

**Dependents:** 101 skills have none (the tops of the graph). The median is 2, and the most is 12 (`EALG.EXPR.SUBSTITUTE`, `ALG.LINSYS.SOLVE-PAIR`). **Ancestors** (everything below a skill): mean 44, median 41.5, most 120.

### Depth

Depth is the longest chain of prerequisite edges below a skill; a skill with no prerequisites has depth 0. **The graph is 25 edges deep** (23 counting essential edges only).

| Band | Mean depth | Deepest |
|---|---|---|
| Classes 5–8 | 2.11 | 5 |
| Classes 9–10 | 5.76 | 10 |
| Classes 11–12 | 12.26 | 19 |
| BE semesters 1–2 | 17.28 | 25 |

The longest chain, 26 skills from the bottom up: `NUM.FRAC.EQUIVALENT` → `NUM.FRAC.MULTIPLY-DIVIDE` → `NUM.POW.LAWS` → `EALG.EXPR.EXPAND` → `EALG.LINEQ.SOLVE` → `GEOM.SHAPE.SIMILAR` → `TRIG.RATIO.DEFINE` → `TRIG.RATIO.STANDARD-ANGLES` → `TRIG.CIRCLE.UNIT` → `TRIG.CIRCLE.SIGNS` → `TRIG.CIRCLE.ALLIED` → `CG.LINE.SLOPE` → `DIF.IDEA.MEANING` → `DIF.IDEA.STANDARD` → `DIF.RULE.LINEARITY` → `DIF.IDEA.EXP-LOG` → `INT.INDEF.STANDARD` → `INT.DEF.EVALUATE` → `INT.DEF.IMPROPER` → `LAP.BASIC.DEFINITION` → `LAP.BASIC.TABLE` → `LAP.BASIC.LINEARITY-SCALING` → `LAP.PROP.FIRST-SHIFT` → `LAP.INVERSE.TABLE` → `LAP.INVERSE.PARTIAL-FRACTIONS` → `LAP.INVERSE.SOLVE-ODE`. It is long because the first year sits on almost all of school maths. Laplace transforms need improper integrals, which need integration, which needs derivatives, which need slope. Slope reaches into unit-circle trigonometry (an obtuse inclination needs allied angles), and from there to similar triangles and fraction arithmetic.

### Every goal skill reaches the foundations (plan §4.4 step 6)

- **6 skills have no prerequisites**, and every one is tagged `foundation-root`: `GEOM.ANGLE.PAIRS` (Class 7), `MENS.AREA.POLYGONS` (Class 7), `NUM.FACT.PRIME` (Class 6), `NUM.FRAC.EQUIVALENT` (Class 5), `NUM.INT.OPS` (Class 6), `PROB.BASIC.SAMPLE-SPACE` (Class 9). A seventh tagged skill, `DATA.REP.FREQUENCY`, has prerequisites of its own. The one root above class 8 is `PROB.BASIC.SAMPLE-SPACE` (class 9). Its authors tagged it a starting point, so the graph treats listing a sample space as needing no earlier skill.
- **Check:** for every skill, every chain of prerequisites below it ends in one of these roots. This holds for all 404 skills, so for all 232 distinct goal skills of the 9 routes. graph:check finds the same: 0 cycles, 0 orphans, 0 `route-starts-high`, 0 `unreachable-destination`.
- **28 skills are in no route yet**, neither a goal nor an ancestor of one. They are still checked, items included, but no route's prior table covers them.
  - 19 are taught in class 11–12 units (CBSE, ISC, PUC). No route goes into classes 11–12 yet, because the board-switch destinations stop at class 10, and no first-year goal builds on these: `FUN.OPS.ARITHMETIC`, `MAT.INV.SOLVE`, `LIM.EVAL.POWER-RULE`, `LIM.CONT.DIFFERENTIABLE`, `DIF.FORM.LOGARITHMIC`, `DIF.APPLY.RATES`, `INT.INDEF.REWRITE`, `INT.FORMS.LINEAR-OVER-QUADRATIC`, `INT.FORMS.ROOTS`, `ODE.BASIC.HOMOGENEOUS`, `DATA.DISP.MEAN-DEVIATION`, `CG.PLANE.TRIANGLE-AREA`, `CG.CONIC.HYPERBOLA`, `S3.SPACE.SECTION`, `S3.LINE.ANGLE`, `S3.LINE.SHORTEST-DISTANCE`, `VEC.ALGEBRA.SECTION`, `TRIG.INV.GRAPHS`, `CPX.ALGEBRA.DIVIDE`. Routes into class 12 (v1.1) will reach them.
  - 6 are taught only by the diploma or ICSE, and no goal builds on them: `MAT.INV.CRAMER`, `INT.AREA.REVOLUTION`, `DATA.REP.STEM-LEAF`, `DATA.REP.BOXPLOT`, `DATA.DISP.QUARTILE`, `VEC.PRODUCT.WORK`.
  - 3 have no mapping at all: `PD.DERIV.IMPLICIT`, `PROB.BASIC.COUNTING`, `CPX.FORM.MULTIPLY-POLAR`. Pass b's reviewers had already noted that `PD.DERIV.IMPLICIT` has no dependent skill.

## Routes

A route's prior table covers its goal skills (what the destination covers) and all their ancestors (plan §6.2). Each gets a starting prior: **0.75** if the origin taught it, **0.30** (a gap) if the destination teaches it at core while the origin didn't teach it or only met it at intro, and **0.50** otherwise, for an ancestor neither syllabus names. graph/src/routes.yaml explains the origins and destinations.

| Route | Origin → destination | Goals | Ancestors in scope | Scope | Taught 0.75 | Gap 0.30 | Default 0.50 | Goals reaching foundations |
|---|---|---|---|---|---|---|---|---|
| `lateral-c20-rvce` | CBSE-MID-2026-27@8 + KSEAB-2026-27@9-10 + DTE-C20 → RVCE-2025@1-2 + RVCE-2025@4 | 119 | 191 | 310 | 94 | 112 | 104 | 119 of 119 |
| `lateral-c20-vtu` | CBSE-MID-2026-27@8 + KSEAB-2026-27@9-10 + DTE-C20 → VTU-2025@1-2 + VTU-2025@3-4 | 143 | 190 | 333 | 93 | 134 | 106 | 143 of 143 |
| `lateral-c25-rvce` | CBSE-MID-2026-27@8 + KSEAB-2026-27@9-10 + DTE-C25 → RVCE-2025@1-2 + RVCE-2025@4 | 119 | 191 | 310 | 109 | 114 | 87 | 119 of 119 |
| `lateral-c25-vtu` | CBSE-MID-2026-27@8 + KSEAB-2026-27@9-10 + DTE-C25 → VTU-2025@1-2 + VTU-2025@3-4 | 143 | 190 | 333 | 110 | 135 | 88 | 143 of 143 |
| `board-switch-cbse9-icse10-2027` | CBSE-MID-2026-27@8 + CBSE-2026-27@9 → CISCE-ICSE-2026-27@9 | 33 | 25 | 58 | 27 | 10 | 21 | 33 of 33 |
| `board-switch-cbse9adv-icse10-2027` | CBSE-MID-2026-27@8 + CBSE-2026-27@9 + CBSE-ADV-2026-27@9 → CISCE-ICSE-2026-27@9 | 33 | 25 | 58 | 33 | 8 | 17 | 33 of 33 |
| `board-switch-icse10-cbse11-2027` | CISCE-ICSE-2026-27@9-10 → CBSE-2026-27@10 | 35 | 31 | 66 | 42 | 5 | 19 | 35 of 35 |
| `board-switch-icse9-cbse10-2027` | CISCE-ICSE-2026-27@9 → CBSE-2026-27@9 | 36 | 28 | 64 | 26 | 14 | 24 | 36 of 36 |
| `board-switch-kseab10-cbse11-2027` | KSEAB-2026-27@9-10 → CBSE-2026-27@10 | 35 | 31 | 66 | 43 | 0 | 23 | 35 of 35 |

Split between the goals themselves and their ancestors:

| Route | Goals at 0.75 / 0.30 / 0.50 | Ancestors at 0.75 / 0.50 | Gaps by strand |
|---|---|---|---|
| `lateral-c20-rvce` | 4 / 112 / 3 | 90 / 101 | VCAL 18, LAP 15, NM 14, LA 10, NT 10, MI 9, ODE 8, DATA 7, PD 7, POL 7, PDE 5, SER 2 |
| `lateral-c20-vtu` | 3 / 134 / 6 | 90 / 100 | LA 27, NM 20, ODE 17, VCAL 15, LAP 13, POL 9, MI 7, PD 7, PROB 7, PDE 5, SER 4, INT 3 |
| `lateral-c25-rvce` | 2 / 114 / 3 | 107 / 84 | VCAL 18, LAP 15, NM 14, LA 11, NT 10, MI 9, DATA 8, ODE 8, PD 7, POL 7, PDE 5, SER 2 |
| `lateral-c25-vtu` | 2 / 135 / 6 | 108 / 82 | LA 28, NM 20, ODE 17, VCAL 15, LAP 13, POL 9, MI 7, PD 7, PROB 7, PDE 5, SER 4, INT 3 |
| `board-switch-cbse9-icse10-2027` | 23 / 10 / 0 | 4 / 21 | TRIG 3, EALG 2, FUN 2, NUM 2, DATA 1 |
| `board-switch-cbse9adv-icse10-2027` | 25 / 8 / 0 | 8 / 17 | TRIG 3, EALG 2, NUM 2, DATA 1 |
| `board-switch-icse10-cbse11-2027` | 28 / 5 / 2 | 14 / 17 | ALG 2, DATA 1, MENS 1, NUM 1 |
| `board-switch-icse9-cbse10-2027` | 21 / 14 / 1 | 5 / 23 | PROB 3, SEQ 3, ALG 2, CG 2, MENS 2, EALG 1, NUM 1 |
| `board-switch-kseab10-cbse11-2027` | 35 / 0 / 0 | 8 / 23 | none |

- **Lateral routes:** 94–96% of the goals are gaps (134–135 of 143 to VTU, 112–114 of 119 to RVCE). The diploma barely touches first-year BE maths. Linear algebra, numerical methods, ODEs, vector calculus and Laplace transforms make up most of the gaps. Of the ancestors, 90–108 were taught by the diploma or school (0.75), and 82–101 are named by neither syllabus (0.50).
- **C-25 against C-20** (to VTU): C-25 credits 25 ancestors that C-20 doesn't, mostly complex numbers, vectors, limits and functions (strands CPX, DIF, FUN, LIM, TRIG, VEC), and C-20 credits 7 that C-25 doesn't (`CG.LINE.ANGLE`, `DIF.APPLY.EXTREMA`, `DIF.FORM.INVERSE-TRIG`, `INT.AREA.BETWEEN-CURVES`, `INT.FORMS.QUADRATIC`, `MAT.DET.ORDER-3`, `TRIG.ID.SUM-PRODUCT`).
- **Board switches:** KSEAB → CBSE class 11 has no gap at all, as the research expects (the same NCERT class 10 book). ICSE → CBSE class 11 has exactly the 5 known ones. The class 9 → 10 switches have 8–14.
- An ancestor never gets 0.30: a gap has to be a skill the destination teaches.

## Where faculty review should start (plan §4.4 step 7)

The plan asks for expert review of only the uncertain and hub edges, with kappa measured on a gold sample of about 150 edges and a target of at least 0.9 precision on essential edges.

### Hub edges

An edge's **reach** is the number of skills whose prerequisite chains run through it: its dependent skill plus everything that depends on that skill. An edge with a large reach is load-bearing. If it is wrong, the learner model draws wrong inferences across hundreds of skills, and every route that reaches it pulls in the wrong ancestors. 109 edges have a reach of 100 or more, and 356 edges touch one of the 65 gateway skills. The top 25:

| Skill | Needs | Strength | conf | Passes | Reach |
|---|---|---|---|---|---|
| `NUM.FRAC.MULTIPLY-DIVIDE` Multiply and divide fractions (Class 7) | `NUM.FRAC.EQUIVALENT` Find equivalent fractions and reduce a fraction to lowest terms (Class 5) | essential | 0.9 | a + b | 375 |
| `EALG.EXPR.TERMS` Identify terms and coefficients and combine like terms (Class 7) | `NUM.INT.OPS` Calculate with positive and negative integers (Class 6) | essential | 0.9 | a + b | 362 |
| `NUM.FACT.HCF-LCM` Find the HCF and LCM of whole numbers (Class 6) | `NUM.FACT.PRIME` Write the prime factorisation of a whole number (Class 6) | essential | 0.9 | a + b | 353 |
| `NUM.POW.LAWS` Apply the laws of integer exponents (Class 8) | `NUM.FACT.PRIME` Write the prime factorisation of a whole number (Class 6) | helpful | 0.9 | b + c | 350 |
| `NUM.POW.LAWS` Apply the laws of integer exponents (Class 8) | `NUM.FRAC.MULTIPLY-DIVIDE` Multiply and divide fractions (Class 7) | helpful | 0.9 | a + b | 350 |
| `NUM.POW.LAWS` Apply the laws of integer exponents (Class 8) | `NUM.INT.OPS` Calculate with positive and negative integers (Class 6) | essential | 0.9 | a + b | 350 |
| `NUM.FRAC.ADD` Add and subtract fractions with unlike denominators (Class 6) | `NUM.FACT.HCF-LCM` Find the HCF and LCM of whole numbers (Class 6) | helpful | 0.9 | a + b | 349 |
| `NUM.FRAC.ADD` Add and subtract fractions with unlike denominators (Class 6) | `NUM.FRAC.EQUIVALENT` Find equivalent fractions and reduce a fraction to lowest terms (Class 5) | essential | 0.9 | a + b | 349 |
| `EALG.EXPR.EXPAND` Expand products of algebraic expressions (Class 8) | `EALG.EXPR.TERMS` Identify terms and coefficients and combine like terms (Class 7) | essential | 0.9 | a + b | 343 |
| `EALG.EXPR.EXPAND` Expand products of algebraic expressions (Class 8) | `NUM.POW.LAWS` Apply the laws of integer exponents (Class 8) | essential | 0.9 | a + b | 343 |
| `NUM.INT.ORDER-OPS` Evaluate expressions using the order of operations (Class 6) | `NUM.INT.OPS` Calculate with positive and negative integers (Class 6) | essential | 0.9 | a + b | 337 |
| `EALG.EXPR.SUBSTITUTE` Evaluate an expression by substitution (Class 7) | `EALG.EXPR.TERMS` Identify terms and coefficients and combine like terms (Class 7) | helpful | 0.5 | a | 336 |
| `EALG.EXPR.SUBSTITUTE` Evaluate an expression by substitution (Class 7) | `NUM.FRAC.MULTIPLY-DIVIDE` Multiply and divide fractions (Class 7) | helpful | 0.9 | a + c | 336 |
| `EALG.EXPR.SUBSTITUTE` Evaluate an expression by substitution (Class 7) | `NUM.INT.ORDER-OPS` Evaluate expressions using the order of operations (Class 6) | essential | 0.9 | a + b | 336 |
| `EALG.LINEQ.SOLVE` Solve a linear equation in one variable (Class 8) | `EALG.EXPR.EXPAND` Expand products of algebraic expressions (Class 8) | essential | 0.9 | a + c | 327 |
| `EALG.LINEQ.SOLVE` Solve a linear equation in one variable (Class 8) | `NUM.FRAC.ADD` Add and subtract fractions with unlike denominators (Class 6) | helpful | 0.9 | a + c | 327 |
| `EALG.FACTOR.SQUARE-IDENTITIES` Use the square identities (Class 8) | `EALG.EXPR.EXPAND` Expand products of algebraic expressions (Class 8) | essential | 0.9 | a + b | 323 |
| `NUM.POW.ROOTS` Find squares, cubes, square roots and cube roots (Class 8) | `NUM.FACT.PRIME` Write the prime factorisation of a whole number (Class 6) | essential | 0.9 | a + b | 319 |
| `NUM.POW.ROOTS` Find squares, cubes, square roots and cube roots (Class 8) | `NUM.INT.OPS` Calculate with positive and negative integers (Class 6) | essential | 0.9 | a + b | 319 |
| `EALG.FACTOR.COMMON` Factorise by common factors and by grouping (Class 8) | `EALG.EXPR.EXPAND` Expand products of algebraic expressions (Class 8) | essential | 0.9 | a + b | 311 |
| `EALG.FACTOR.COMMON` Factorise by common factors and by grouping (Class 8) | `NUM.FACT.HCF-LCM` Find the HCF and LCM of whole numbers (Class 6) | essential | 0.9 | a + b | 311 |
| `EALG.FACTOR.TRINOMIAL` Factorise a quadratic trinomial (Class 9) | `EALG.FACTOR.COMMON` Factorise by common factors and by grouping (Class 8) | essential | 0.9 | a + b | 310 |
| `EALG.FACTOR.TRINOMIAL` Factorise a quadratic trinomial (Class 9) | `EALG.FACTOR.SQUARE-IDENTITIES` Use the square identities (Class 8) | helpful | 0.5 | a | 310 |
| `EALG.EXPR.RATIONAL` Simplify and combine algebraic fractions (Class 9) | `EALG.FACTOR.TRINOMIAL` Factorise a quadratic trinomial (Class 9) | essential | 0.9 | a + b | 300 |
| `EALG.EXPR.RATIONAL` Simplify and combine algebraic fractions (Class 9) | `NUM.FRAC.ADD` Add and subtract fractions with unlike denominators (Class 6) | essential | 0.9 | a + b | 300 |

These are almost all class 5–9 arithmetic and algebra that both first passes agree on, and they are probably right. They are checked first because they carry the most weight. **The uncertain hub edges** carry a lot of weight with only one pass behind them, so they are the most urgent: the conf 0.5 edges with a reach of 50 or more.

| Skill | Needs | Strength | conf | Passes | Reach |
|---|---|---|---|---|---|
| `EALG.EXPR.SUBSTITUTE` Evaluate an expression by substitution (Class 7) | `EALG.EXPR.TERMS` Identify terms and coefficients and combine like terms (Class 7) | helpful | 0.5 | a | 336 |
| `EALG.FACTOR.TRINOMIAL` Factorise a quadratic trinomial (Class 9) | `EALG.FACTOR.SQUARE-IDENTITIES` Use the square identities (Class 8) | helpful | 0.5 | a | 310 |
| `NUM.DEC.OPERATIONS` Calculate with decimals (Class 6) | `NUM.INT.OPS` Calculate with positive and negative integers (Class 6) | helpful | 0.5 | a | 248 |
| `EALG.LINEQ.WORD` Form and solve a linear equation from a word problem (Class 8) | `EALG.EXPR.SUBSTITUTE` Evaluate an expression by substitution (Class 7) | helpful | 0.5 | a | 216 |
| `GEOM.SHAPE.SIMILAR` Use similar triangles to find lengths (Class 10) | `EALG.LINEQ.SOLVE` Solve a linear equation in one variable (Class 8) | helpful | 0.5 | a | 204 |
| `TRIG.RATIO.DEFINE` Define the trigonometric ratios in a right triangle (Class 10) | `GEOM.SHAPE.PYTHAGORAS` Apply Pythagoras' theorem and its converse (Class 8) | essential | 0.5 | a | 203 |
| `ALG.POLY.TERMINOLOGY` Describe a polynomial by its degree, terms and value (Class 9) | `EALG.LINEQ.SOLVE` Solve a linear equation in one variable (Class 8) | helpful | 0.5 | b | 197 |
| `TRIG.CIRCLE.UNIT` Define the trigonometric functions on the unit circle (Class 11) | `TRIG.RATIO.STANDARD-ANGLES` Recall exact ratios of the standard angles (Class 10) | essential | 0.5 | a | 197 |
| `FUN.REL.CARTESIAN` Form Cartesian products and relations (Class 11) | `CG.PLANE.PLOT` Plot and read points in the Cartesian plane (Class 9) | helpful | 0.5 | a | 187 |
| `LIM.IDEA.INTUITIVE` Explain a limit from tables and graphs (Class 11) | `NUM.DEC.OPERATIONS` Calculate with decimals (Class 6) | helpful | 0.5 | a | 158 |
| `EALG.EXPR.POWERS` Simplify algebraic expressions with integer and fractional powers (Class 9) | `EALG.EXPR.TERMS` Identify terms and coefficients and combine like terms (Class 7) | helpful | 0.5 | a | 151 |
| `FUN.EXPLOG.EXPONENTIAL` Describe exponential functions and their graphs (Class 11) | `FUN.GRAPH.STANDARD` Sketch the standard real functions (Class 11) | helpful | 0.5 | a | 127 |
| `FUN.OPS.COMPOSE` Compose functions (Class 11) | `EALG.EXPR.RATIONAL` Simplify and combine algebraic fractions (Class 9) | helpful | 0.5 | b | 122 |
| `CG.PLANE.DISTANCE` Find the distance between two points (Class 9) | `EALG.FACTOR.TRINOMIAL` Factorise a quadratic trinomial (Class 9) | helpful | 0.5 | b | 88 |
| `TRIG.RATIO.FROM-ONE` Find all the ratios from one of them (Class 10) | `NUM.FRAC.COMPOUND` Simplify a compound fraction (Class 8) | helpful | 0.5 | a | 62 |
| `TRIG.ID.COMPOUND` Use the compound-angle formulas (Class 11) | `TRIG.CIRCLE.ALLIED` Reduce allied angles (Class 11) | essential | 0.5 | a | 61 |
| `S3.SPACE.COORDINATES` Locate points in three dimensions (Class 11) | `MENS.SOLID.PRISMS` Find surface areas and volumes of cuboids and cylinders (Class 8) | helpful | 0.5 | b | 52 |

### Uncertain edges

#### 1. The 95 conf 0.5 edges

One pass of three proposed each of these, and pass c said no. Of them, 20 are essential, and they matter most because essential edges gate what the tutor teaches next. All 20 are in the gold sample:

| Skill | Needs | Strength | conf | Passes | Reach |
|---|---|---|---|---|---|
| `TRIG.RATIO.DEFINE` Define the trigonometric ratios in a right triangle (Class 10) | `GEOM.SHAPE.PYTHAGORAS` Apply Pythagoras' theorem and its converse (Class 8) | essential | 0.5 | a | 203 |
| `TRIG.CIRCLE.UNIT` Define the trigonometric functions on the unit circle (Class 11) | `TRIG.RATIO.STANDARD-ANGLES` Recall exact ratios of the standard angles (Class 10) | essential | 0.5 | a | 197 |
| `TRIG.ID.COMPOUND` Use the compound-angle formulas (Class 11) | `TRIG.CIRCLE.ALLIED` Reduce allied angles (Class 11) | essential | 0.5 | a | 61 |
| `VEC.ALGEBRA.DEFINE` Tell vectors from scalars and name the types of vectors (Class 12) | `CG.PLANE.DISTANCE` Find the distance between two points (Class 9) | essential | 0.5 | a | 45 |
| `VEC.ALGEBRA.DEFINE` Tell vectors from scalars and name the types of vectors (Class 12) | `S3.SPACE.COORDINATES` Locate points in three dimensions (Class 11) | essential | 0.5 | b | 45 |
| `VEC.ALGEBRA.ADD-SCALE` Add, subtract and scale vectors (Class 12) | `ALG.LINSYS.SOLVE-PAIR` Solve a pair of linear equations (Class 9) | essential | 0.5 | b | 35 |
| `MAT.BASIC.MULTIPLY` Multiply two matrices (Class 12) | `MAT.BASIC.ADD-SCALE` Add, subtract and scale matrices (Class 12) | essential | 0.5 | a | 27 |
| `CPX.ALGEBRA.DEFINE` Describe a complex number by its real and imaginary parts (Class 11) | `ALG.LINSYS.SOLVE-PAIR` Solve a pair of linear equations (Class 9) | essential | 0.5 | b | 18 |
| `SEQ.PATTERN.SIGMA` Read and write sigma notation (Class 11) | `SEQ.PROG.AP-SUM` Find the sum of an arithmetic progression (Class 10) | essential | 0.5 | a | 16 |
| `CPX.ALGEBRA.QUADRATIC` Solve a quadratic equation with complex roots (Class 11) | `CPX.ALGEBRA.ARITHMETIC` Add, subtract and multiply complex numbers (Class 11) | essential | 0.5 | a | 10 |
| `DIF.RULE.QUOTIENT` Use the quotient rule (Class 11) | `DIF.RULE.PRODUCT` Use the product rule (Class 11) | essential | 0.5 | a | 8 |
| `LA.MAP.LINEARITY` Decide whether a map is a linear transformation (BE semester 1) | `LA.SPACE.SUBSPACE` Recognise vector spaces and test subspaces (BE semester 1) | essential | 0.5 | a | 4 |
| `VCAL.CURVILINEAR.TRANSFORM` Convert between Cartesian, cylindrical and spherical coordinates (BE semester 1) | `S3.SPACE.SURFACES` Recognise standard surfaces from their equations (BE semester 1) | essential | 0.5 | b | 3 |
| `ODE.EXACT.TEST-SOLVE` Solve an exact equation (BE semester 1) | `ODE.BASIC.SEPARABLE` Solve a separable equation (Class 12) | essential | 0.5 | a | 2 |
| `LA.NUMERIC.JACOBI` Find the eigenvalues of a symmetric matrix by Jacobi's method (BE semester 2) | `LA.EIGEN.PROPERTIES` Use the properties of eigenvalues (BE semester 1) | essential | 0.5 | b | 1 |
| `LA.NUMERIC.JACOBI` Find the eigenvalues of a symmetric matrix by Jacobi's method (BE semester 2) | `TRIG.ID.DOUBLE` Use the double-angle formulas (Class 11) | essential | 0.5 | a | 1 |
| `LA.SOLVE.GAUSS-SEIDEL` Solve a system by Gauss–Seidel iteration (BE semester 1) | `EALG.EXPR.SUBSTITUTE` Evaluate an expression by substitution (Class 7) | essential | 0.5 | b | 1 |
| `NM.ODE.MILNE` Use Milne's predictor–corrector method (BE semester 2) | `NM.QUAD.SIMPSON-THIRD` Integrate numerically with Simpson's 1/3 rule (BE semester 2) | essential | 0.5 | a | 1 |
| `NM.QUAD.WEDDLE` Integrate numerically with Weddle's rule (BE semester 2) | `NM.QUAD.SIMPSON-EIGHTH` Integrate numerically with Simpson's 3/8 rule (BE semester 2) | essential | 0.5 | b | 1 |
| `POL.CURVATURE.POLAR` Find the radius of curvature of a polar curve (BE semester 1) | `POL.COORD.CURVES` Recognise and sketch standard polar curves (BE semester 1) | essential | 0.5 | a | 1 |

The 75 helpful ones are listed in the appendix.

#### 2. Strength splits

155 essential edges have at least one pass that called them helpful (85 a + b, 46 b + c, 24 a + c). The merge takes the strongest strength, so these are where essential precision is most at risk. The load-bearing ones (reach ≥ 100): `EALG.EXPR.EXPAND` needs `NUM.POW.LAWS`; `EALG.LINEQ.SOLVE` needs `EALG.EXPR.EXPAND`; `NUM.POW.ROOTS` needs `NUM.FACT.PRIME`; `NUM.POW.ROOTS` needs `NUM.INT.OPS`; `NUM.REAL.RATIONAL` needs `NUM.INT.OPS`; `NUM.DEC.OPERATIONS` needs `NUM.DEC.CONVERT`; `NUM.RATIO.PROPORTION` needs `NUM.FRAC.MULTIPLY-DIVIDE`; `MENS.AREA.CIRCLE` needs `EALG.EXPR.SUBSTITUTE`; `ALG.LINSYS.GRAPH` needs `EALG.EXPR.SUBSTITUTE`; `ALG.LINSYS.GRAPH` needs `EALG.LINEQ.REARRANGE`; `FUN.SET.NOTATION` needs `NUM.REAL.RATIONAL`; `GEOM.SHAPE.CIRCLE-PARTS` needs `GEOM.ANGLE.TRIANGLE-SUM`; `MENS.AREA.SECTOR` needs `GEOM.SHAPE.CIRCLE-PARTS`; `CG.LINE.SLOPE` needs `TRIG.CIRCLE.ALLIED`; `FUN.GRAPH.STANDARD` needs `ALG.LINSYS.GRAPH`; `FUN.GRAPH.STANDARD` needs `NUM.INT.ABSOLUTE`; `LIM.IDEA.INTUITIVE` needs `FUN.GRAPH.STANDARD`; `DIF.IDEA.STANDARD` needs `DIF.IDEA.MEANING`; `DIF.IDEA.EXP-LOG` needs `DIF.RULE.LINEARITY`.

#### 3. Order or alternative?

Pass a listed these pairs as alternatives (relates_to), while pass b gave an order. Pass c then voted:

| Pair | Edge in the build | conf | Pass c | Suggested fix |
|---|---|---|---|---|
| `ALG.LINSYS.GRAPH` ~ `CG.LINE.SLOPE` | `CG.LINE.SLOPE` needs `ALG.LINSYS.GRAPH` (helpful) | 0.9 | yes | drop the relates_to (two passes give an order) |
| `LIM.EVAL.FACTORISE` ~ `LIM.EVAL.RATIONALISE` | `LIM.EVAL.RATIONALISE` needs `LIM.EVAL.FACTORISE` (essential) | 0.9 | yes | drop the relates_to (two passes give an order) |
| `NM.DIFF.NEWTON-BACKWARD` ~ `NM.DIFF.NEWTON-FORWARD` | `NM.DIFF.NEWTON-BACKWARD` needs `NM.DIFF.NEWTON-FORWARD` (essential) | 0.9 | yes | drop the relates_to (two passes give an order) |
| `NM.QUAD.SIMPSON-EIGHTH` ~ `NM.QUAD.WEDDLE` | `NM.QUAD.WEDDLE` needs `NM.QUAD.SIMPSON-EIGHTH` (essential) | 0.5 | no | faculty call: drop the edge, or drop the relates_to |
| `NM.ROOT.REGULA-FALSI` ~ `NM.ROOT.SECANT` | `NM.ROOT.SECANT` needs `NM.ROOT.REGULA-FALSI` (essential) | 0.9 | yes | drop the relates_to (two passes give an order) |
| `NUM.REAL.DECIMAL-EXPANSION` ~ `NUM.REAL.RATIONAL` | `NUM.REAL.DECIMAL-EXPANSION` needs `NUM.REAL.RATIONAL` (helpful) | 0.5 | no | faculty call: drop the edge, or drop the relates_to |
| `NUM.REAL.DECIMAL-EXPANSION` ~ `SEQ.PROG.GP-INFINITE` | `SEQ.PROG.GP-INFINITE` needs `NUM.REAL.DECIMAL-EXPANSION` (helpful) | 0.5 | no | faculty call: drop the edge, or drop the relates_to |
| `ODE.BASIC.FORM` ~ `PDE.FORM.CONSTANTS` | `PDE.FORM.CONSTANTS` needs `ODE.BASIC.FORM` (helpful) | 0.9 | yes | drop the relates_to (two passes give an order) |


#### 4. Calls the pass-c judges flagged as debatable

These are now conf 0.9, on two passes: `NM.ROOT.NEWTON-RAPHSON` needs `DIF.RULE.PRODUCT`; `NM.ROOT.NEWTON-RAPHSON` needs `DIF.IDEA.EXP-LOG`; `PD.DERIV.FIRST` needs `DIF.IDEA.EXP-LOG`; `SER.INDET.LHOPITAL` needs `DIF.IDEA.EXP-LOG`. Each turns on whether a differentiation tool used on most problems of a method is a direct prerequisite of it. Judge 1 also flagged `TRIG.RATIO.DEFINE` / `GEOM.SHAPE.PYTHAGORAS` (no), `DATA.CORR.REGRESSION` / `DATA.FIT.LINE` (no), `POL.COORD.CURVES` / `FUN.GRAPH.EVEN-ODD` (yes) and `NT.CONG.EULER-FERMAT` / `NT.DIV.PRIMES` (yes).

### The gold sample

[faculty-review-sample.md](faculty-review-sample.md) is the blind form: 150 pairs, 81 in the school layer (for a PU lecturer and a CBSE teacher) and 69 in the engineering layer (for RVCE faculty). [faculty-review-key.md](faculty-review-key.md) holds what the graph says about each pair and how to score the forms. The sample is stratified so it over-weights exactly the edges above:

| Cell | What it holds | Population | Sampled |
|---|---|---|---|
| A1 | a + b agree, essential, load-bearing (reach ≥ 100) | 75 | 15 |
| A2 | a + b agree, essential, reach < 100 | 475 | 40 |
| A3 | a + b agree, helpful | 58 | 8 |
| B1 | two of three (pass c confirmed a one-pass edge), essential | 76 | 12 |
| B2 | two of three (pass c confirmed a one-pass edge), helpful | 65 | 10 |
| C1 | one of three (pass c said no), essential: every one | 20 | 20 |
| C2 | one of three (pass c said no), helpful | 75 | 15 |
| D1 | control: proposed by a pass but implied by a longer path (dropped as redundant) | 244 | 15 |
| D2 | control: same cluster, never proposed, no path either way | 402 | 15 |

87 of the pairs are essential edges, enough to estimate the precision of all 646 essential edges to about ±0.07 (95%, weighted by cell). Cell A2 gets the most rows because it holds most of the essential edges. The 30 control pairs are pairs the graph says are *not* direct prerequisites (implied, or never proposed), so kappa has both kinds of answer. A pair's cell is not shown on the form.

## Appendix: the 75 helpful conf 0.5 edges

| Skill | Needs | Strength | conf | Passes | Reach |
|---|---|---|---|---|---|
| `ALG.POLY.TERMINOLOGY` Describe a polynomial by its degree, terms and value (Class 9) | `EALG.LINEQ.SOLVE` Solve a linear equation in one variable (Class 8) | helpful | 0.5 | b | 197 |
| `ALG.QUAD.DISCRIMINANT` Use the discriminant to describe the roots (Class 10) | `ALG.QUAD.FACTOR` Solve a quadratic equation by factorisation (Class 10) | helpful | 0.5 | b | 5 |
| `CG.CONIC.REGIONS` Sketch a region bounded by lines and curves (Class 12) | `ALG.INEQ.LINEAR` Solve a linear inequality in one variable (Class 11) | helpful | 0.5 | a | 13 |
| `CG.CONIC.SECTIONS` Recognise the conic sections (Class 11) | `MENS.SOLID.ROUND` Find surface areas and volumes of cones and spheres (Class 9) | helpful | 0.5 | a | 32 |
| `CG.LINE.POINT-DISTANCE` Find the distance of a point from a line (Class 11) | `CG.PLANE.DISTANCE` Find the distance between two points (Class 9) | helpful | 0.5 | a | 33 |
| `CG.PLANE.DISTANCE` Find the distance between two points (Class 9) | `EALG.FACTOR.TRINOMIAL` Factorise a quadratic trinomial (Class 9) | helpful | 0.5 | b | 88 |
| `CG.PLANE.TRIANGLE-AREA` Find the area of a triangle from its vertices (Class 10) | `MENS.AREA.POLYGONS` Find the perimeter and area of rectilinear shapes (Class 7) | helpful | 0.5 | a | 1 |
| `CMB.COUNT.FACTORIAL` Evaluate and simplify factorials (Class 11) | `EALG.EXPR.RATIONAL` Simplify and combine algebraic fractions (Class 9) | helpful | 0.5 | a | 35 |
| `CPX.FORM.EXPONENTIAL` Use Euler's formula and the exponential form (Class 12) | `FUN.EXPLOG.NATURAL` Work with e, natural logarithms and change of base (Class 11) | helpful | 0.5 | a | 10 |
| `DATA.CORR.PEARSON` Compute Karl Pearson's correlation coefficient (BE semester 1) | `CG.PLANE.PLOT` Plot and read points in the Cartesian plane (Class 9) | helpful | 0.5 | a | 2 |
| `DATA.CORR.REGRESSION` Find and use the regression lines (BE semester 1) | `DATA.FIT.LINE` Fit a straight line by least squares (BE semester 1) | helpful | 0.5 | a | 1 |
| `DIF.APPLY.MONOTONIC` Find where a function increases or decreases (Class 12) | `TRIG.INV.EQUATIONS` Find the general solution of a basic trigonometric equation (Class 11) | helpful | 0.5 | b | 5 |
| `DIF.APPLY.OPTIMISE` Solve an optimisation problem (Class 12) | `FUN.REL.DOMAIN-RANGE` Find the domain and range of a real function from its formula (Class 11) | helpful | 0.5 | b | 2 |
| `DIF.IDEA.FIRST-PRINCIPLES` Differentiate from first principles (Class 11) | `CMB.COUNT.BINOMIAL` Expand a binomial power (Class 11) | helpful | 0.5 | a | 3 |
| `EALG.EXPR.POWERS` Simplify algebraic expressions with integer and fractional powers (Class 9) | `EALG.EXPR.TERMS` Identify terms and coefficients and combine like terms (Class 7) | helpful | 0.5 | a | 151 |
| `EALG.EXPR.SUBSTITUTE` Evaluate an expression by substitution (Class 7) | `EALG.EXPR.TERMS` Identify terms and coefficients and combine like terms (Class 7) | helpful | 0.5 | a | 336 |
| `EALG.FACTOR.TRINOMIAL` Factorise a quadratic trinomial (Class 9) | `EALG.FACTOR.SQUARE-IDENTITIES` Use the square identities (Class 8) | helpful | 0.5 | a | 310 |
| `EALG.LINEQ.WORD` Form and solve a linear equation from a word problem (Class 8) | `EALG.EXPR.SUBSTITUTE` Evaluate an expression by substitution (Class 7) | helpful | 0.5 | a | 216 |
| `FUN.EXPLOG.EXPONENTIAL` Describe exponential functions and their graphs (Class 11) | `FUN.GRAPH.STANDARD` Sketch the standard real functions (Class 11) | helpful | 0.5 | a | 127 |
| `FUN.GRAPH.EVEN-ODD` Identify even and odd functions (Class 11) | `TRIG.CIRCLE.ALLIED` Reduce allied angles (Class 11) | helpful | 0.5 | a | 23 |
| `FUN.OPS.COMPOSE` Compose functions (Class 11) | `EALG.EXPR.RATIONAL` Simplify and combine algebraic fractions (Class 9) | helpful | 0.5 | b | 122 |
| `FUN.REL.CARTESIAN` Form Cartesian products and relations (Class 11) | `CG.PLANE.PLOT` Plot and read points in the Cartesian plane (Class 9) | helpful | 0.5 | a | 187 |
| `GEOM.SHAPE.SIMILAR` Use similar triangles to find lengths (Class 10) | `EALG.LINEQ.SOLVE` Solve a linear equation in one variable (Class 8) | helpful | 0.5 | a | 204 |
| `INT.INDEF.REWRITE` Rewrite an integrand algebraically before integrating (Class 12) | `EALG.FACTOR.CUBE-IDENTITIES` Use the cube identities (Class 9) | helpful | 0.5 | a | 1 |
| `INT.SPECIAL.GAMMA` Use the gamma function (BE semester 2) | `CMB.COUNT.PERMUTATIONS` Count arrangements with permutations (Class 11) | helpful | 0.5 | a | 2 |
| `INT.SPECIAL.REDUCTION` Use the reduction formulae for powers of sine and cosine (BE semester 1) | `INT.INDEF.TRIG-IDENTITIES` Integrate trigonometric expressions using identities (Class 12) | helpful | 0.5 | a | 2 |
| `LA.EIGEN.DIAGONALISE` Diagonalise a matrix with its modal matrix (BE semester 1) | `LA.SPACE.INDEPENDENCE` Test vectors for linear independence (BE semester 1) | helpful | 0.5 | a | 1 |
| `LA.MAP.RANK-NULLITY` Find the kernel and range and use the rank–nullity theorem (BE semester 1) | `FUN.REL.ONE-ONE-ONTO` Classify a function as one-one, onto or bijective (Class 12) | helpful | 0.5 | a | 1 |
| `LA.NUMERIC.POWER-METHOD` Find the dominant eigenvalue by the power method (BE semester 1) | `NUM.DEC.ROUND` Round to decimal places and significant figures (Class 7) | helpful | 0.5 | b | 1 |
| `LA.ROW.ECHELON-RANK` Reduce a matrix to echelon form and find its rank (BE semester 1) | `MAT.DET.ORDER-3` Evaluate a 3 × 3 determinant (Class 12) | helpful | 0.5 | a | 22 |
| `LA.SOLVE.LU` Solve a system by LU decomposition (BE semester 1) | `MAT.DET.PROPERTIES` Use the properties of determinants (Class 12) | helpful | 0.5 | b | 1 |
| `LA.SPACE.INNER-PRODUCT` Use inner products and orthogonality (BE semester 1) | `VEC.PRODUCT.CROSS` Compute a cross product and use it for areas (Class 12) | helpful | 0.5 | b | 1 |
| `LA.SPACE.ROW-COLUMN` Find the row space and column space of a matrix (BE semester 1) | `MAT.BASIC.TRANSPOSE` Transpose a matrix and use symmetry (Class 12) | helpful | 0.5 | a | 2 |
| `LA.SYS.CONSISTENCY` Decide whether a linear system is consistent by rank (BE semester 1) | `MAT.BASIC.MULTIPLY` Multiply two matrices (Class 12) | helpful | 0.5 | a | 17 |
| `LAP.INVERSE.CONVOLUTION` Use the convolution theorem (BE semester 2) | `INT.METHOD.PARTS-REPEATED` Integrate by parts more than once (Class 12) | helpful | 0.5 | a | 1 |
| `LAP.PROP.DERIVATIVE-INTEGRAL` Transform derivatives and integrals (BE semester 2) | `DIF.RULE.SECOND` Find second derivatives (Class 12) | helpful | 0.5 | a | 2 |
| `LAP.PROP.DERIVATIVE-INTEGRAL` Transform derivatives and integrals (BE semester 2) | `LAP.PROP.FIRST-SHIFT` Use the first shifting theorem (BE semester 2) | helpful | 0.5 | b | 2 |
| `LAP.PROP.DIVIDE-T` Transform f(t)/t by integrating in s (BE semester 2) | `INT.METHOD.PARTIAL-FRACTIONS` Integrate a rational function with partial fractions (Class 12) | helpful | 0.5 | a | 1 |
| `LAP.SPECIAL.IMPULSE` Transform the unit impulse function (BE semester 2) | `LIM.EVAL.EXP-LOG` Evaluate limits with exponential and logarithmic standard forms (Class 11) | helpful | 0.5 | b | 1 |
| `LIM.CONT.POINT` Test continuity at a point (Class 12) | `LIM.EVAL.TRIG` Evaluate limits with sin x/x and tan x/x (Class 11) | helpful | 0.5 | b | 6 |
| `LIM.IDEA.INTUITIVE` Explain a limit from tables and graphs (Class 11) | `NUM.DEC.OPERATIONS` Calculate with decimals (Class 6) | helpful | 0.5 | a | 158 |
| `MAT.DET.ORDER-3` Evaluate a 3 × 3 determinant (Class 12) | `ALG.QUAD.FACTOR` Solve a quadratic equation by factorisation (Class 10) | helpful | 0.5 | b | 46 |
| `MI.APPLY.CENTROID` Find a centre of gravity with multiple integrals (BE semester 2) | `INT.DEF.PROPERTIES` Use the properties of definite integrals (Class 12) | helpful | 0.5 | b | 1 |
| `MI.ITERATED.DOUBLE` Evaluate a double integral as an iterated integral (BE semester 2) | `PD.DERIV.FIRST` Find first-order partial derivatives (BE semester 1) | helpful | 0.5 | b | 14 |
| `NM.DIFF.DERIVATIVES` Differentiate numerically from Newton's formulas (BE semester 2) | `DIF.APPLY.MOTION` Find velocity and acceleration from a displacement function (Class 12) | helpful | 0.5 | b | 1 |
| `NM.DIFF.NEWTON-FORWARD` Interpolate with Newton's forward difference formula (BE semester 2) | `CMB.COUNT.COMBINATIONS` Count selections with combinations (Class 11) | helpful | 0.5 | a | 5 |
| `NM.DIFF.TABLES` Build forward and backward difference tables (BE semester 2) | `EALG.LINEQ.SOLVE` Solve a linear equation in one variable (Class 8) | helpful | 0.5 | b | 6 |
| `NM.DIFF.TABLES` Build forward and backward difference tables (BE semester 2) | `SEQ.PATTERN.RULES` Describe a sequence by an explicit or recursive rule (Class 9) | helpful | 0.5 | b | 6 |
| `NM.INTERP.LAGRANGE` Interpolate with Lagrange's formula (BE semester 2) | `SEQ.PATTERN.SIGMA` Read and write sigma notation (Class 11) | helpful | 0.5 | b | 2 |
| `NM.ODE.ADAMS-BASHFORTH` Use the Adams–Bashforth predictor–corrector method (BE semester 2) | `NM.DIFF.NEWTON-BACKWARD` Interpolate with Newton's backward difference formula (BE semester 2) | helpful | 0.5 | a | 1 |
| `NM.ODE.ADAMS-BASHFORTH` Use the Adams–Bashforth predictor–corrector method (BE semester 2) | `NM.ODE.RUNGE-KUTTA` Solve an initial-value problem by the fourth-order Runge–Kutta method (BE semester 2) | helpful | 0.5 | a | 1 |
| `NM.ODE.MILNE` Use Milne's predictor–corrector method (BE semester 2) | `NM.ODE.RUNGE-KUTTA` Solve an initial-value problem by the fourth-order Runge–Kutta method (BE semester 2) | helpful | 0.5 | a | 1 |
| `NM.ROOT.REGULA-FALSI` Find a root by the regula falsi method (BE semester 2) | `CG.LINE.INTERCEPTS` Find the intercepts of a line (Class 11) | helpful | 0.5 | b | 2 |
| `NT.DIV.GCD` Find a gcd with the Euclidean algorithm (BE semester 2) | `EALG.LINEQ.REARRANGE` Make a variable the subject of a formula (Class 9) | helpful | 0.5 | b | 8 |
| `NUM.DEC.OPERATIONS` Calculate with decimals (Class 6) | `NUM.INT.OPS` Calculate with positive and negative integers (Class 6) | helpful | 0.5 | a | 248 |
| `NUM.REAL.DECIMAL-EXPANSION` Classify decimal expansions and convert recurring decimals (Class 9) | `NUM.REAL.RATIONAL` Place and compare rational numbers on the number line (Class 8) | helpful | 0.5 | b | 5 |
| `ODE.BASIC.LINEAR` Solve a linear first-order equation (Class 12) | `ODE.BASIC.SEPARABLE` Solve a separable equation (Class 12) | helpful | 0.5 | a | 4 |
| `ODE.NONLINEAR.CLAIRAUT` Solve Clairaut's equation and equations reducible to it (BE semester 1) | `ODE.NONLINEAR.SOLVABLE-P` Solve a first-order equation solvable for p (BE semester 1) | helpful | 0.5 | a | 1 |
| `ODE.VARIABLE.OSCILLATIONS` Model a mass–spring system or an L-C-R circuit (BE semester 1) | `TRIG.CIRCLE.GRAPHS` Sketch the graphs of sin, cos and tan (Class 11) | helpful | 0.5 | b | 1 |
| `ODE.VARIABLE.OSCILLATIONS` Model a mass–spring system or an L-C-R circuit (BE semester 1) | `TRIG.ID.COMPOUND` Use the compound-angle formulas (Class 11) | helpful | 0.5 | a | 1 |
| `ODE.VARIABLE.PARAMETERS` Solve by variation of parameters (BE semester 1) | `INT.METHOD.PARTS` Integrate by parts (Class 12) | helpful | 0.5 | a | 1 |
| `PDE.FORM.CONSTANTS` Form a PDE by eliminating arbitrary constants (BE semester 2) | `ALG.LINSYS.SOLVE-PAIR` Solve a pair of linear equations (Class 9) | helpful | 0.5 | a | 3 |
| `POL.CURVATURE.CARTESIAN` Find the radius of curvature of y = f(x) (BE semester 1) | `TRIG.ID.HYPERBOLIC` Define the hyperbolic functions and use their identities (BE semester 1) | helpful | 0.5 | a | 5 |
| `POL.TANGENT.INTERSECTION` Find the angle between two polar curves (BE semester 1) | `CG.LINE.ANGLE` Find the angle between two lines (Class 11) | helpful | 0.5 | b | 2 |
| `S3.SPACE.COORDINATES` Locate points in three dimensions (Class 11) | `MENS.SOLID.PRISMS` Find surface areas and volumes of cuboids and cylinders (Class 8) | helpful | 0.5 | b | 52 |
| `SEQ.PROG.GP-INFINITE` Sum an infinite geometric series (Class 11) | `NUM.REAL.DECIMAL-EXPANSION` Classify decimal expansions and convert recurring decimals (Class 9) | helpful | 0.5 | b | 3 |
| `SER.EXPAND.MACLAURIN` Expand a function in a Maclaurin series (BE semester 1) | `CMB.COUNT.BINOMIAL` Expand a binomial power (Class 11) | helpful | 0.5 | a | 5 |
| `SER.EXPAND.MACLAURIN` Expand a function in a Maclaurin series (BE semester 1) | `SEQ.PATTERN.SIGMA` Read and write sigma notation (Class 11) | helpful | 0.5 | a | 5 |
| `TRIG.ID.HYPERBOLIC` Define the hyperbolic functions and use their identities (BE semester 1) | `DIF.RULE.PRODUCT` Use the product rule (Class 11) | helpful | 0.5 | b | 21 |
| `TRIG.ID.HYPERBOLIC` Define the hyperbolic functions and use their identities (BE semester 1) | `TRIG.ID.PYTHAGOREAN` Use the Pythagorean identities (Class 10) | helpful | 0.5 | a | 21 |
| `TRIG.ID.TRIPLE` Use the triple-angle formulas (Class 11) | `EALG.FACTOR.CUBE-IDENTITIES` Use the cube identities (Class 9) | helpful | 0.5 | a | 4 |
| `TRIG.RATIO.FROM-ONE` Find all the ratios from one of them (Class 10) | `NUM.FRAC.COMPOUND` Simplify a compound fraction (Class 8) | helpful | 0.5 | a | 62 |
| `TRIG.RATIO.HEIGHTS` Solve heights-and-distances problems (Class 10) | `NUM.DEC.ROUND` Round to decimal places and significant figures (Class 7) | helpful | 0.5 | a | 1 |
| `VCAL.INT.GREEN` Apply Green's theorem in the plane (BE semester 2) | `MI.ITERATED.POLAR` Change a double integral to polar coordinates (BE semester 2) | helpful | 0.5 | b | 2 |
| `VEC.PRODUCT.CROSS` Compute a cross product and use it for areas (Class 12) | `TRIG.RATIO.STANDARD-ANGLES` Recall exact ratios of the standard angles (Class 10) | helpful | 0.5 | a | 12 |

## Checking these numbers

From `bridge/`:

```bash
npm run graph:check -- --summary     # skills, clusters, strands, edges after reduction, agreed edges, redundant, items, manual, routes
node -e 'const g=require("../graph/build/graph.json"); console.log(g.counts); const c={}; for (const e of g.edges) { const k=e.strength+" "+e.conf+" "+e.passes.join(""); c[k]=(c[k]||0)+1 } console.log(c)'
node -e 'const g=require("../graph/build/graph.json"); for (const r of g.routes) { const c={}; for (const p of r.priors) c[p.prior]=(c[p.prior]||0)+1; console.log(r.id, r.destinationSkills.length, r.priors.length, c) }'
```

The pass a / pass b counts before reduction count every proposed pair, implied ones included: they are the `passes` of the merged edges before the reduction. graph:check's 266 redundant-edge warnings list the 244 dropped pairs, once per proposal. Pass c's yes votes are the edges in `graph/src/edges-pass-c/`. Its no votes are every conf 0.5 edge in the build, since each of those is a disputed edge pass c didn't accept. Pass c voted on all 236: the 141 now at conf 0.9 with c in `passes`, plus the 95 still at 0.5.
