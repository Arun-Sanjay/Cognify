# Board-switch deltas: what the destination assumes that the origin never taught

The route-aware part of the graph (plan §2, §4.3, §6.2), worked out by hand from the official 2026-27 documents for four realistic switches. Compiled 2026-11-13 from the notes in this folder: `CBSE-2026-27.md`, `KSEAB-2026-27.md`, `CISCE-2026-27.md`, and `../catch-up/CBSE-MID-2026-27.md`. A later step turns each row into `covers` mappings. The compiled route diff should then reproduce these rows (see "Use as a test fixture" at the end).

## How to read the tables

- **Depth** follows plan §4.3. **intro** means the topic is met or named, with little practice and not examined beyond recognition. **core** means it is taught, practised and examined. **extended** means proofs, harder applications, or an optional advanced course. "none" means not taught at all.
- **Dest.** is how the destination covers the skill *by the class the student joins*. That is what the destination's teachers assume. **Origin** is how the origin covered it by the time the student left.
- **Prior** is the learner model's starting value, computed as `priorFor` in `bridge/src/graph/routePriors.ts` does it (plan §6.2). It is **0.30** when Dest. is core or extended and Origin is none or intro. Otherwise it is **0.75** when the origin teaches the skill at any depth (0.60 on Catch-up), and **0.5** when neither side maps it. "0.5 (pending)" means the origin's coverage is unverified, so the row can't be decided yet. A ★ marks rows where the 0.30 rule applies. "Origin" includes the student's earlier classes (e.g. old NCERT 7 for a KSEAB class 9 student), which is why routes need class bounds (`routes-proposal.yaml`).
- **Need** is **essential** when the destination's first chapters use the skill straight away, and **helpful** when it is used later or only sometimes.
- **Refs.** `CBSE-IX p.5` is a PDF page of the CBSE 2026-27 class IX curriculum. `ADV-IX p.22` is a printed page of CBSE's class 9 Advanced Level material. `NCERT-X I p.24` and `NCERT-X II p.42` are printed pages of NCERT class 10 (KTBS 2026-27 reprint, Part I or II). `NCERT-IX` works the same way. `NCERT-XI p.151` is a printed page of NCERT class 11 (revised 2022). `GP8 II p.1` is *Ganita Prakash* 8 Part II. `ICSE-28 IX §7` and `ICSE-27 X §2(vi)` are sections of the CISCE syllabus for that exam year.

## The four switches at a glance

| # | Switch | Cohort | Size of the gap | Headline |
|---|---|---|---|---|
| 1 | KSEAB class 10 → CBSE class 11 | SSLC 2027 → CBSE XI 2027-28 | **Almost none** in topics | Both boards used the same NCERT 2022 class 9–10 books. The real gaps are language of instruction (Kannada medium), and two things neither board's class 10 guarantees but class 11 assumes. From the 2028–29 cohorts on, it becomes switch 3's gap plus whatever the new CBSE class 10 adds. |
| 2 | ICSE class 10 → CBSE class 11 | ICSE 2027 → CBSE XI 2027-28 | **Small, mostly method and notation** | The ICSE student is ahead on slope and lines, GP, logs, matrices and sets notation. They are behind on the grouped median and mode by formula, sectors, zero–coefficient relations and consistency conditions, plus notation (inequation vs inequality; tables). |
| 3 | KSEAB class 9 → CBSE class 10 | KA class 9 2026-27 → CBSE X 2027-28 | **Large** | CBSE moved most of old class 10 into its new class 9: AP and GP, slope, pairs of equations, distance and midpoint, sectors, probability with tree diagrams, plus brand-new topics. A KSEAB class 9 student has none of it. |
| 4a | CBSE class 9 → ICSE class 10 | CBSE IX 2026-27 → ICSE X 2027-28 | **Medium** | ICSE class 9 trigonometry (ICSE 10 builds on it), compound interest, logarithms, constructions, class boundaries. |
| 4b | ICSE class 9 → CBSE class 10 | ICSE IX 2026-27 → CBSE X 2027-28 | **Large** | Like switch 3, minus what ICSE 9 shares (distance formula, solving pairs, chords, Heron), and the ICSE student brings trigonometry early. |

## Switch 1: KSEAB (SSLC) class 10 → CBSE class 11

**Origin**: KSEAB class 9 and 10 in 2025-27, i.e. NCERT class 9 and 10, revised October 2022. **Destination**: CBSE class 11 (2026-27 curriculum as the proxy; a new NCERT class 11 book is reported for 2027-28, content unknown). CBSE class 10 in 2026-27 uses the *same* NCERT class 10 book (`CBSE-2026-27.md`, class X), so the usual "what did your board never teach" question has almost no answer for this cohort.

| Skill / topic | Dest. (CBSE) | Origin (KSEAB) | Need | Prior | Notes |
|---|---|---|---|---|---|
| Every NCERT class 9–10 chapter (real numbers, polynomials, pairs, quadratics, AP, similarity, coordinates, trigonometry, circles, areas, solids, statistics, probability) | core (CBSE-X pp.3–7) | core (same book: NCERT-X I pp.1–131, II pp.1–105) | essential | 0.75 | Identical content. Use the normal prior. |
| Random experiments, outcomes, sample space as a set | assumed by NCERT-XI p.289, but **formative only** in CBSE-XI 2026-27 (CBSE-XI p.6) | intro (NCERT-X II p.90, theoretical probability) | essential for XI ch 14 | 0.75 (rule) | The rule gives 0.75 (origin intro, destination intro), but **neither** board's exam guarantees it. Add one placement probe before class 11 probability. |
| Area of a triangle from its vertices; collinearity by area | not in CBSE X since 2022; NCERT-XI ch 9 recalls only distance, section and midpoint (p.151–152); CBSE XII does it with determinants | none (removed in 2022) | helpful | 0.5 | Same for both. No route penalty. |
| Grouped median by formula | core (CBSE-X p.7; recalled at NCERT-XI p.268) | core (NCERT-X II pp.76–88) | essential for XI Statistics | 0.75 | Same book. (Contrast switch 2.) |
| **English mathematical vocabulary** (for a Kannada-medium SSLC student) | every CBSE class is taught in English or Hindi | Kannada-medium KTBS edition (`KSEAB-2026-27.md`, mediums) | essential | — | Not a maths prior. Route it to the **language** branch (plan §5 rules 6 and 22): rephrase and gloss, don't re-teach the maths. Record the student's medium at onboarding. |
| Exam typology | CBSE XI paper: 25% applying + 20% analysing/evaluating/creating (CBSE-XI p.5) | KSEAB I PUC blueprint: 20% apply + 10% higher; 40% easy (PUC blueprint p.1). The SSLC 2026-27 split was not found | helpful | — | A style gap, not a skill gap. Mention it in the plan, don't model it. |

**Later cohorts (projection, not verified).** The CBSE class 11 cohort of 2028-29 will have done the new class 9 (2026-27) and the new class 10 (book reported for 2027-28). A KSEAB SSLC 2028 student who stays on old NCERT books then misses **all of switch 3** and whatever the new class 10 adds. If KTBS adopts *Ganita Manjari* in 2027-28, with the one-year lag it showed for *Ganita Prakash* 7 and 8 (`../catch-up/KA-STATE-2026-27.md`), the gap shrinks again. **Re-run this analysis every academic year**; mappings are versioned per year for this reason (plan §4.1).

## Switch 2: ICSE class 10 → CBSE class 11

**Origin**: ICSE 2027 class X (session 2026-27), on top of ICSE class IX (we read ICSE 2028 IX; ICSE 2027 IX assumed equal). **Destination**: CBSE class 11 2026-27, assuming CBSE class 10 2026-27 (= NCERT X 2022).

| Skill / topic | Dest. (CBSE) | Origin (ICSE) | Need | Prior | Notes |
|---|---|---|---|---|---|
| ★ Median of grouped data by the formula l + ((n/2 − cf)/f)·h | core (CBSE-X p.7; NCERT-X II pp.76–88), and NCERT-XI p.268 uses it for mean deviation about the median | intro: the median and quartiles are **read from a less-than ogive** (ICSE-27 X §6) | essential (XI Statistics) | 0.30 | Teach the formula as "the ogive, done by algebra": a bridge, not a fresh topic. |
| ★ Mode of grouped data by the formula | core (CBSE-X p.7) | intro: the mode is read **from a histogram** (ICSE-27 X §6) | helpful (not used in XI) | 0.30 | Same bridge. |
| Mean of grouped data (direct, assumed mean, step deviation) | core (CBSE-X p.7) | core: direct, "short-cut" and step deviation (ICSE-27 X §6) | essential | 0.75 | ICSE's "short-cut method" is CBSE's "assumed mean method". Gloss it. |
| ★ Area of a sector and a segment; arc length | core (CBSE-X p.7; NCERT-X II pp.42–48) | none: ICSE-28 IX §6(b) **excludes sectors** other than quadrants and semicircles; ICSE X has none | helpful: NCERT-XI ch 3 teaches s = rθ itself (pp.43–46) | 0.30 | Low priority. Class XI re-derives arc length. |
| ★ Relation between zeros and coefficients of a quadratic (α + β = −b/a, αβ = c/a) | core (CBSE-X p.3; NCERT-X I pp.18–23) | none: ICSE-27 X §2(ii) is nature of roots and solving; §2(iv) is the factor and remainder theorems | helpful (XI ch 4; heavily used in entrance tests) | 0.30 | |
| ★ Consistency of a pair of linear equations (ratio conditions; parallel, coincident, intersecting) | core (CBSE-X p.4; NCERT-X I pp.24–37) | intro: solves pairs by elimination, substitution, cross-multiplication and graph (ICSE-28 IX §3(iii), §8), but has **no consistency conditions** | helpful (XI linear inequalities; XII determinants) | 0.30 | |
| ★ Fundamental theorem of arithmetic; HCF and LCM by prime factors | core (CBSE-X p.3; NCERT-X I pp.2–5) | none in the ICSE 9–10 syllabi (HCF and LCM are middle school; the ICSE middle stage isn't mapped) | helpful (barely used in XI) | 0.30 | Low priority. It is in scope only if the destination includes class 10. |
| Irrationality proofs (√2, √3, √5) | core (CBSE-X p.3) | core (ICSE-28 IX §1) | helpful | 0.75 | |
| Probability: sample space and events | intro→assumed (NCERT-XI p.289; formative in CBSE-XI p.6) | **core** (ICSE-27 X §7 names random experiments, sample space and events) | essential | 0.75 | ICSE student ahead. |
| Linear inequalities on ℝ | core (taught in XI: NCERT-XI pp.89–99) | core, as **"linear inequations"** with replacement sets N, W, Z, R and set-builder answers (ICSE-27 X §2(i)) | essential | 0.75 | **Notation shift**: interval notation (−∞, 5] vs {x : x ∈ R, x ≤ 5}; dots on a number line for integer sets vs shaded rays. |
| Slope; y = mx + c; two-point form; parallel and perpendicular lines | core (taught in XI: NCERT-XI pp.151–175) | core (ICSE-27 X §2(vii)(b)) | — | 0.75 | ICSE ahead. A good first-session quick win (plan §5 rule 20). |
| GP: nth term, sum | core (XI: NCERT-XI pp.139–143) | core (ICSE-27 X §2(vi)) | — | 0.75 | ICSE ahead. |
| Logarithms and their laws | used in XI ch 2 (logarithmic function) and ch 12 (limits) | core (ICSE-28 IX §3(v)) | — | 0.75 | ICSE ahead, but **base convention**: ICSE logs are base 10 with tables. NCERT-XI writes logₑ explicitly, and NCERT XII ch 5 (about p.128) writes `log x` for base e. |
| Trigonometric ratios and standard values; identities; heights and distances | recalled (NCERT-XI pp.49, 51) | core (ICSE-28 IX §7; ICSE-27 X §5) | essential | 0.75 | ICSE students may reach for **trig tables**. CBSE expects exact values at standard angles (CBSE-X p.6). |
| Matrices (2×2 operations) | taught in XII | core, without determinants (ICSE-27 X §2(v)) | — | 0.75 | ICSE ahead for XII. Determinants are new. |
| Similar triangles, BPT | core, with a BPT proof (CBSE-X p.5) | core: applications, proofs not included (ICSE-27 X §3(a)) | not needed in XI | 0.75 | Proof-writing practice differs. Not a class XI prerequisite. |

**Origin extras** (ICSE taught them, CBSE XI doesn't assume them): GST, recurring deposits, shares and dividends; ratio-proportion properties (componendo–dividendo); reflection in lines; loci; tangent–secant and alternate-segment theorems; areas of similar triangles; ogives, quartiles and IQR. They earn no penalty, but ogive and quartile skills make a fast bridge to the median formula.

## Switch 3: KSEAB class 9 → CBSE class 10 (from 2027-28)

**Origin**: KSEAB class 9 in 2026-27 = NCERT IX 2022 (`KSEAB-2026-27.md`). **Destination**: CBSE class 10 in 2027-28. Its book is unpublished, but it builds on CBSE class IX 2026-27 (`CBSE-2026-27.md`), so "Dest." below is the CBSE IX course. Where the topic was old class 10 content, KSEAB will teach it in *its* class 10, which the switcher never takes.

| Skill / topic | Dest. (CBSE IX) | Origin (KSEAB IX) | Need | Prior | Notes |
|---|---|---|---|---|---|
| ★ Graph of a linear equation in two variables | core (CBSE-IX pp.5–6; *Ganita Manjari* ch 2, ch 13) | none: NCERT-IX I pp.55–59 has solutions of a single equation, no graphs | essential | 0.30 | |
| ★ Slope and y-intercept of y = ax + b; linear growth and decay models | core (CBSE-IX p.5) | none (first in NCERT-XI p.152) | essential | 0.30 | |
| ★ Pair of linear equations: graphical solution, consistent and inconsistent pairs, substitution, elimination, word problems | core (CBSE-IX p.6) | none (it is KSEAB **class 10**: NCERT-X I pp.24–37) | essential | 0.30 | Unknown whether the new CBSE X re-teaches it. Assume not. |
| ★ Sequences by explicit and recursive rules | core (CBSE-IX p.5; GM ch 8) | none | essential (AP, GP) | 0.30 | |
| ★ AP: nth term, graph; sum of the first n natural numbers | core (CBSE-IX p.5) | none (KSEAB class 10: NCERT-X I pp.48–71) | essential | 0.30 | |
| ★ GP: nth term, graph; fractals; Tower of Hanoi | core (CBSE-IX p.5) | none (first in PUC I: NCERT-XI p.139) | essential if new CBSE X extends GP | 0.30 | |
| ★ Simplifying rational algebraic expressions | core (CBSE-IX p.6) | none | essential for later algebra | 0.30 | Identities and factorisation themselves are core on both sides (NCERT-IX I pp.25–42) → 0.75. |
| ★ Distance and midpoint formulas; collinearity and right-angle tests with coordinates | core (CBSE-IX p.7; GM ch 1) | intro: plotting only (NCERT-IX I pp.43–53); formulas are KSEAB class 10 (NCERT-X I pp.98–111) | essential | 0.30 | |
| ★ Medians concurrent and cut 2:1 (centroid); midpoint quadrilateral; fourth vertex of a parallelogram by coordinates | core (CBSE-IX p.9) | none (parallelogram properties and the midpoint theorem are core: NCERT-IX II pp.22–33 → 0.75) | helpful | 0.30 | |
| ★ Circumcircle and circumcentre; where it lies for each triangle type | core (CBSE-IX p.9) | intro (circle theorems on chords, arcs and cyclic quadrilaterals are core: NCERT-IX II pp.34–47) | helpful | 0.30 | Angle-in-a-circle theorems → 0.75. |
| ★ Arc length; sectors and segments | core (CBSE-IX pp.10–11; GM ch 6) | none (KSEAB class 10: NCERT-X II pp.42–48) | essential | 0.30 | Circumference and area of a circle are core in old NCERT 7 (Perimeter and Area, KTBS 2025-26 Part 2 p.37) → 0.75. |
| ★ Brahmagupta's formula (cyclic quadrilateral) | core (CBSE-IX p.11) | none (Heron's formula is core: NCERT-IX II pp.49–54) | helpful | 0.30 | |
| ★ Surface area and volume of a pyramid | core (CBSE-IX p.12) | none (cone and sphere are core: NCERT-IX II pp.55–68; cuboid and cylinder core in old NCERT 8 → 0.75) | helpful | 0.30 | |
| ★ Weighted average; framing a statistical question | core (CBSE-IX p.12; GM ch 10) | none | essential (statistics strand) | 0.30 | |
| ★ Stacked and 100% stacked bar graphs | core (CBSE-IX p.12) | none (NCERT-IX II pp.69–84: bar graphs, histograms, frequency polygons) | helpful | 0.30 | |
| Mean, median, mode of ungrouped data | core (CBSE-IX p.12) | core in old NCERT 7 (Data Handling, KTBS 2025-26 Part 1 p.44); nothing in old IX | essential | 0.75 | Two years stale; worth one placement probe. |
| ★ Probability: randomness, probability scale, empirical vs theoretical, sample space, tree diagrams and tables | core (CBSE-IX p.12; GM ch 7) | none: no probability in NCERT-IX 2022, none in old NCERT 8; first in KSEAB class 10 (NCERT-X II p.90) | essential | 0.30 | |
| ★ Propositions, converses and counterexamples; why SSA fails | core (CBSE-IX p.8; GM ch 9) | intro (appendix "Proofs in Mathematics", NCERT-IX I pp.83–102; the converse is in NCERT-X I p.124) | helpful | 0.30 | |
| ★ Proof that √2 (and √3) is irrational; density of the rationals | core (CBSE-IX p.4) | intro (irrationals introduced, NCERT-IX I pp.5–8; the proofs are KSEAB class 10, NCERT-X I p.6) | helpful | 0.30 | |
| ★ Simple algorithms and computational thinking | core (GM ch 11; CG-9 throughout CBSE-IX) | none | helpful (low) | 0.30 | Not examined as a separate unit (CBSE-IX p.4 marks table). Low priority. |
| ★ (Advanced Level only) sets; logarithms; relations and functions; forms of a line; permutations and combinations; GP sums, infinite GP, method of differences | extended (ADV-IX pp.1–94) | none | only if the student joins at Advanced Level | 0.30 | Whether Advanced continues into CBSE X in 2027-28 is reported, not confirmed. |

**Origin extras** (KSEAB class 9 has them, CBSE IX doesn't list them): the factor and remainder theorems (NCERT-IX I p.32ff), laws of exponents for real numbers and rationalising denominators (NCERT-IX I pp.15–24), and cone and sphere surface area and volume as a whole chapter. No penalty. They are quick wins.

**Not a gap, despite the plan:** trigonometry is **not** in CBSE class IX 2026-27 (CBSE-IX p.4). It is only an NCF-SE secondary-stage competency (C-4.6, CBSE-IX p.2). Expect it in the new class 10, which teaches it to everyone.

## Switch 4: CBSE ↔ ICSE at class 9

### 4a. CBSE class 9 (2026-27) → ICSE class 10 (2027-28)

**Destination**: ICSE X (ICSE 2028), which assumes ICSE IX (ICSE 2028 IX). **Origin**: CBSE IX 2026-27 plus *Ganita Prakash* 6–8.

| Skill / topic | Dest. (ICSE IX) | Origin (CBSE) | Need | Prior | Notes |
|---|---|---|---|---|---|
| ★ Trigonometric ratios (sin, cos, tan and reciprocals); standard-angle values; complementary angles; one-triangle problems | core (ICSE-28 IX §7) | none (CBSE teaches trigonometry in class 10: CBSE-X p.6) | **essential**: ICSE X §5 identities and heights and distances build on it straight away | 0.30 | The biggest single gap in this direction. |
| ★ Compound interest (formula, half-yearly, growth, depreciation, CI vs SI) | core (ICSE-28 IX §2) | none: GP8 II p.1 covers percentages only; old NCERT 8 has no compound interest; simple interest is in old NCERT 7 (Comparing Quantities) | helpful (ICSE X recurring deposits use a simple-interest formula) | 0.30 | |
| ★ Logarithms: conversion and laws | core (ICSE-28 IX §3(v)) | none at the standard level; extended at Advanced Level (ADV-IX pp.22–37) | helpful (ICSE X allows log tables) | 0.30 | 0.75 if the student took CBSE Advanced. |
| Indices: zero, negative, fractional | core (ICSE-28 IX §3(iv)) | core for integer powers (GP8 I pp.19–47, "Power Play"); fractional powers unverified (*Ganita Manjari* ch 3) | essential | 0.5 (pending) | Integer-power skills → 0.75. Fractional-power skills become 0.30 if *Ganita Manjari* lacks them. |
| Expansions with cubes and three terms; factorising a³ ± b³ | core (ICSE-28 IX §3(i–ii)) | core-ish: CBSE-IX p.6 "more identities" (which ones isn't listed) | essential | 0.5 (pending) | Check *Ganita Manjari* ch 4. The square identities are core on both sides → 0.75. |
| ★ Solving simultaneous equations by cross-multiplication | core (ICSE-28 IX §3(iii)) | none (substitution and elimination only, CBSE-IX p.6) | helpful | 0.30 | |
| ★ Triangle inequalities (greater side ↔ greater angle; sum of two sides) | core, no proofs (ICSE-28 IX §4(i)(b)) | none | helpful | 0.30 | |
| ★ Equal intercept theorem | core (ICSE-28 IX §4(i)(c)) | none (midpoint theorem and converse are core, CBSE-IX p.9 → 0.75) | helpful | 0.30 | |
| Pythagoras theorem with an area proof | core (ICSE-28 IX §4(i)(d)) | core (GP8 II pp.33–54) | essential | 0.75 | Name: CBSE says "Baudhayana–Pythagoras". |
| ★ Ruler-and-compass constructions: quadrilaterals, parallelograms, rhombus, regular hexagon; polygon angle sums | core (ICSE-28 IX §4(ii)(b)) | intro: Sulbasutra square (CBSE-IX p.7); constructions in GP6 ch 8 and GP7 II ch 6 | **essential** for ICSE X §3(d) constructions (tangents, circumcircle, incircle, hexagon) | 0.30 | |
| ★ Area theorems: parallelograms and triangles on the same base between the same parallels | core (ICSE-28 IX §4(ii)(c)) | intro (a median halves a triangle, CBSE-IX p.10) | helpful (ICSE X areas of similar triangles) | 0.30 | |
| ★ Grouped frequency tables: class limits vs boundaries; making discontinuous classes continuous; frequency polygons | core (ICSE-28 IX §5) | intro (CBSE-IX p.12 lists graphical representation, not boundaries) | **essential** for ICSE X §6 histograms and ogives | 0.30 | |
| ★ Surds; rationalising denominators | core (ICSE-28 IX §1) | intro (CBSE-IX p.4 lists rationals, irrationals and expansions, not rationalising) | helpful | 0.30 | Unverified: *Ganita Manjari* ch 3 may cover it, in which case 0.75. |
| Circle area and circumference, including rings | core (ICSE-28 IX §6(b)) | core (CBSE-IX p.10) | | 0.75 | |
| Cuboids with inner and outer dimensions; cost; cross-section × height | core (ICSE-28 IX §6(c)) | core (CBSE-IX pp.11–12) | | 0.75 | |
| Graphical solution of a pair; distance formula | core (ICSE-28 IX §8) | core (CBSE-IX pp.6–7) | | 0.75 | |

**Origin extras** (CBSE IX has them, ICSE X will teach them anyway): AP and GP, slope and line equations, angle-in-a-circle theorems, cylinder, cone and sphere, probability. Quick wins in ICSE X. Sectors and segments, Brahmagupta's formula, pyramids, weighted averages and algorithms are extras that ICSE never asks for.

### 4b. ICSE class 9 (2026-27) → CBSE class 10 (2027-28)

**Destination**: CBSE X 2027-28, built on CBSE IX 2026-27. **Origin**: ICSE IX (ICSE 2028).

| Skill / topic | Dest. (CBSE IX) | Origin (ICSE IX) | Need | Prior | Notes |
|---|---|---|---|---|---|
| ★ Sequences; AP nth term; sum of first n naturals | core (CBSE-IX p.5) | none (AP and GP are ICSE **X** §2(vi)) | essential | 0.30 | |
| ★ GP nth term and graphs | core (CBSE-IX p.5) | none | essential | 0.30 | |
| ★ Slope and y-intercept; linear growth and decay | core (CBSE-IX p.5) | none (slope is ICSE X §2(vii)(b)) | essential | 0.30 | Graphing a linear equation itself is core in ICSE IX §8 → 0.75. |
| ★ Consistent and inconsistent pairs (nature of solutions) | core (CBSE-IX p.6) | intro (solving is core, ICSE-28 IX §3(iii)) | essential | 0.30 | Solving a pair → 0.75. |
| ★ Polynomial vocabulary (degree, terms, coefficients, linear polynomials); simplifying rational expressions | core (CBSE-IX pp.5–6) | intro (expansions and factorisation are core, ICSE-28 IX §3(i–ii)) | essential | 0.30 | |
| ★ Midpoint formula; collinearity and right-angle tests | core (CBSE-IX p.7) | intro (distance formula only, ICSE-28 IX §8; midpoint in ICSE X) | essential | 0.30 | |
| ★ Euclid's axioms and postulates; proof by contradiction | core (CBSE-IX p.7) | intro (theorems are proved, but there is no axiomatic unit) | helpful | 0.30 | |
| Congruence criteria; isosceles properties | core (CBSE-IX p.8) | core (ICSE-28 IX §4(i)(a–b)) | | 0.75 | ★ Propositions, converses and SSA (dest. core, origin intro) → 0.30. |
| ★ Medians concurrent 2:1; midpoint quadrilateral; 4-gon symmetry and tiling | core (CBSE-IX p.9) | none (midpoint theorem core → 0.75; centroid in ICSE X §2(vii)(b)) | helpful | 0.30 | |
| ★ Angle at centre = 2 × angle on circle; same segment; semicircle; cyclic quadrilaterals; circumcircle | core (CBSE-IX p.9) | none (only chord and arc properties in ICSE-28 IX §4(iii); angle properties are ICSE X §3(c)) | essential | 0.30 | |
| ★ Arc length; sectors and segments | core (CBSE-IX pp.10–11) | intro (sectors excluded except quadrants and semicircles, ICSE-28 IX §6(b)) | essential | 0.30 | |
| ★ Brahmagupta's formula | core (CBSE-IX p.11) | none (Heron's formula is core, ICSE-28 IX §6(a) → 0.75) | helpful | 0.30 | |
| ★ Surface area and volume of cylinder, cone, sphere, hemisphere, pyramid | core (CBSE-IX pp.11–12) | intro (cube and cuboid only, ICSE-28 IX §6(c)) | essential (CBSE X combinations of solids) | 0.30 | |
| ★ Weighted average; stacked bar graphs | core (CBSE-IX p.12) | none | helpful | 0.30 | Mean and median of ungrouped data are core in ICSE-28 IX §5 → 0.75. |
| ★ Probability, including tree diagrams | core (CBSE-IX p.12) | none (ICSE X §7) | essential | 0.30 | |
| ★ Algorithms | core (GM ch 11) | none | helpful (low) | 0.30 | |
| Real numbers, irrationality proofs, number line | core (CBSE-IX p.4) | core (ICSE-28 IX §1) | | 0.75 | ★ Density of the rationals and the square-root spiral (not in ICSE-28 IX §1) → 0.30. |

**Origin extras**: trigonometric ratios (likely needed in the new CBSE X, so the ICSE student is ahead), compound interest, logarithms, cross-multiplication, triangle inequalities, constructions, area theorems.

### 4c. Entering class 9 from the other board's class 8

Not analysed. CISCE's classes I–VIII curriculum was not read, and ICSE middle schools use private publishers' books. Before building this route, read the CISCE class 8 curriculum and compare it with *Ganita Prakash* 8 (`../catch-up/CBSE-MID-2026-27.md`).

## Notation and vocabulary the tutor must bridge

| Idea | CBSE (2026-27) | KSEAB / old NCERT | ICSE / ISC | Tutor action |
|---|---|---|---|---|
| Four-sided polygon | "4-gon" in CBSE-IX (p.4, p.9); *Ganita Manjari* ch 12 is titled "Quadrilaterals" | quadrilateral | quadrilateral; "rectilinear figures" (ICSE-28 IX §4(ii)) | Use "quadrilateral (4-gon)" the first time |
| Pythagoras | "Baudhayana–Pythagoras theorem" (GP8 II ch 9) | Pythagoras theorem | Pythagoras theorem | Gloss both names |
| Fibonacci numbers | "Virahanka numbers" (CBSE-IX p.2, CG-2) | — | — | Gloss |
| Inequalities | "linear inequalities", interval notation (NCERT-XI ch 5) | same | **"linear inequations"**, replacement sets N/W/Z/R, set-builder answers (ICSE-27 X §2(i)) | Show both forms of one solution set side by side |
| Mean of grouped data | direct, **assumed mean**, step deviation | same | direct, **short-cut**, step deviation | Same method; rename |
| Median and mode of grouped data | **formulas** (CBSE-X p.7) | formulas | **graphs**: ogive (median, quartiles), histogram (mode) | Switch 2 bridge rows |
| Trigonometric values | standard angles only; elevation angles 30°/45°/60° (CBSE-X p.6) | same | **tables** allowed (ICSE-27 X preamble, §5(b)) | Expect "I need the table" from ICSE students |
| log | logₑ written out in XI; **`log x` = natural log in XII ch 5** (about p.128) | same | base 10 by default, log tables (ICSE-28 IX §3(v)) | Say the base every time a CBSE XI–XII log appears |
| Zeros of a polynomial | "zeroes" (NCERT spelling) | same | "roots" / factor theorem language | Accept both spellings in the CAS (no effect on grading) |
| Section formula | internal division (CBSE-X p.5) | same | internal division, with the centroid (ICSE-27 X §2(vii)(b)) | — |
| Language of instruction | English or Hindi | **Kannada medium is common** (KTBS publishes 7 mediums) | English | Record the medium; language branch, not maths (plan §5 rules 6, 22) |

## Corrections and confirmations for plan §4.2

1. **"CBSE's new class 9 topics (GP, early trigonometry, slope)"**: GP and slope are confirmed (CBSE-IX p.5). **Trigonometry is not** in the class IX course (p.4); it is only a stage-level competency (p.2). The real list is much longer: pairs of equations, AP, distance and midpoint, arc, sector and segment, theoretical probability (all old class 10), plus weighted averages, stacked bar graphs, tree diagrams, Brahmagupta's formula, pyramids, rational expressions, propositions and converses, and algorithms. There is also an optional Advanced Level with sets, logarithms, functions, line forms, P&C and GP sums.
2. **"SSLC has been NCERT-based since 2018-19 (unverified)"**: true at least since 2018-19 (KSEAB weightage document). In 2026-27 the KTBS class 9–10 books *are* NCERT's revised 2022 editions (ISBNs and copyright pages). PUC has followed NCERT class 11–12 since 2012-13 (secondary sources).
3. **"Karnataka SSLC/PUC as a thin delta on NCERT"**: for 2026-27 it is **no delta** in content. The KSEAB story is (a) the class 9 rewrite in CBSE (switch 3), (b) Kannada medium, and (c) the State Education Policy, which may end NCERT use (no decision found).
4. **"ICSE class 10 teaches commercial maths and matrices without determinants, and CBSE teaches neither"**: confirmed for class 10 (ICSE-27 X §1, §2(v)). CBSE teaches matrices in class 12.
5. **Classes 6–8**: Karnataka now uses NCERT *Ganita Prakash* (classes 7–8 from 2026-27). So Catch-up mappings for Karnataka and CBSE converge for current class 6–8 students, and diverge (old NCERT) for students now in class 9 and above.

## Use as a test fixture

Each ★ row is a claim that "the route diff for this switch contains this skill with prior 0.30". The routes are written out in `routes-proposal.yaml` (ids `board-switch-kseab10-cbse11-2027`, `…-icse10-cbse11-2027`, `…-kseab9-cbse10-2027`, `…-cbse9-icse10-2027`, `…-cbse9adv-icse10-2027`, `…-icse9-cbse10-2027`). After the graph and mappings exist, a test can compute `computeRoutePriors` for each and assert:

- every ★ row's skill(s) get the 0.30 prior;
- switch 1 for the 2027 cohort yields **no** 0.30 skills from topic coverage. A non-empty diff there means a mapping error, because both sides use the same NCERT books;
- no "origin extra" gets 0.30.

These assertions only hold once routes can bound frameworks by class (the `@` syntax proposed in `routes-proposal.yaml`). Without bounds, switch 3 loses most of its ★ rows, because KSEAB-2026-27's class 10 units would count as origin coverage.

"0.5 (pending)" rows should be re-checked against *Ganita Manjari* and the ICSE 2027 class IX syllabus before they become assertions.

## What couldn't be verified

- *Ganita Manjari*'s exact chapter contents (third-party chapter lists only). Several 0.5 and 0.30 rows depend on whether it covers rationalising, fractional indices and cube identities.
- The CBSE class 10 book and syllabus for 2027-28, the new class 11 book, and whether the Advanced Level continues into class 10.
- The ICSE 2027 class IX syllabus (we assumed it matches 2028), the CISCE regulations on whether ICSE X examines class 9 topics, and official cisce.org copies (we read mirrors).
- A 2026-27 SSLC maths blueprint (only 2018-19 found), and the share of Kannada-medium students among likely switchers.
- No study measuring board switchers' actual gaps was found (as plan §4.6 says). Cognify's own placement data would be the first.

## Mapping notes (2026-11-13)

Added when the school mappings were written (`src/mappings/CBSE-2026-27.yaml`, `CBSE-ADV-2026-27`, `CBSE-MID-2026-27`, `KSEAB-2026-27`, `KSEAB-PUC-2026-27`, `KA-STATE-2026-27`, `CISCE-ICSE-2026-27`, `CISCE-ISC-2026-27`). The tables above are unchanged. Skills the routes need but the graph lacks are in `missing-skills.md`.

### The ★ rows against the mappings

The priors below were computed from the mapping files with class bounds, using `priorFor`'s rule, before the pipeline supported bounds (a scratch script; the old-book framework NCERT-2022 came from a draft mapping that isn't in `src/` yet).

- **Every ★ row that has a skill gets 0.30**, and every "0.75" row checked gets 0.75: 83 skill checks across switches 2, 3, 4a (with and without the Advanced Level) and 4b, with no mismatch.
- **Switch 1 with destination `CBSE-2026-27@10`: no 0.30 at all.** Both sides' class 10 units come from one unit list, so this holds by construction. With the proposed `@10-12`, 124 skills get 0.30: every class 11–12 skill, because the origin hasn't taught them yet. Those are "not yet taught", not switch gaps. The same holds for switch 2 (`@10` gives exactly the five ★ rows; `@10-11` adds the class 11 course) and switch 4a (`CISCE-ICSE-2026-27@9` gives 10 skills at 0.30; `@9-10` gives 31, adding ICSE X's own topics). Whoever writes `routes.yaml` should decide whether a destination bound means "classes the student joins after" (then end it at the class before joining) or "everything ahead".
- **★ rows with no skill yet** (the prior can't appear until the skill exists): Euclid's axioms, propositions and converses, centroid and midpoint quadrilateral, circumcircle, circle angle theorems (4b), Brahmagupta's formula, pyramids, weighted average, stacked bar graphs, algorithms (switch 3); compound interest, cross-multiplication, triangle inequalities, the equal intercept theorem, constructions, area theorems and class boundaries (4a, though class boundaries surface as `DATA.REP.FREQUENCY` at 0.30).
- **Rows that come out differently, on purpose:**
  - Density of the rationals (4b ★): folded into `NUM.REAL.RATIONAL`, which ICSE IX covers, so 0.75.
  - Distance and midpoint (switch 3 ★): `CG.PLANE.SECTION` is mapped core in CBSE IX for the midpoint, although division in a ratio m : n is class X. The skill isn't split.
  - "0.5 (pending)" rows can't be expressed by a mapping: a prior of 0.5 needs both sides silent. Fractional indices (`NUM.POW.RATIONAL`, unmapped in CBSE IX) and the cube identities (`EALG.FACTOR.CUBE-IDENTITIES`, intro in CBSE IX) therefore come out at **0.30** for switch 4a until *Ganita Manjari* chs 3–4 are checked. That is the cautious side: placement probes them.
  - ICSE IX decimal expansions are mapped intro (the syllabus names rationals and irrationals as real numbers but not expansions), so `NUM.REAL.DECIMAL-EXPANSION` is 0.30 on switch 4b.
- **ICSE middle school is not mapped.** Angle facts (`GEOM.ANGLE.PAIRS`, `GEOM.ANGLE.TRIANGLE-SUM`) are mapped where ICSE IX examines them, so switch 4b doesn't turn them into false gaps.

### KSEAB deltas from CBSE on the same NCERT books

KSEAB-2026-27 and KSEAB-PUC-2026-27 were generated from the unit list CBSE-2026-27 uses for classes X–XII (the loader has no cross-file alias). The differences are:

1. **Class 9**: a different course altogether (the old NCERT book vs CBSE's new class IX). That is switch 3.
2. **Class 10**: none. The units are identical.
3. **I PUC vs CBSE XI**: CBSE adds, at intro, the topics it teaches but assesses only formatively (CBSE-XI p.6) and the ones its curriculum names but the 2022 book has no section for: composition of functions, general solutions of trigonometric equations, the polar form and complex roots of quadratics, the 3-D section formula, the chain rule in class XI, exponential and logarithmic functions and their limits. PUC follows the book chapter by chapter, so KSEAB-PUC has none of them. The I PUC assessment plan also stops at 14.1.3 in Probability, so the addition theorem (`PROB.BASIC.ADDITION`) is intro in KSEAB-PUC and core in CBSE. A KSEAB I PUC → CBSE XII switch (not analysed above) would therefore start with exactly one 0.30 from class 11: `PROB.BASIC.ADDITION`.
4. **II PUC vs CBSE XII**: none (same chapters; no II PUC blueprint was found, so every chapter is taken as examined).
5. **No 2026-27 SSLC blueprint** was found, so the whole SSLC book is mapped as examined.
6. **Medium of instruction** (Kannada) changes no depth. It stays a language branch.

### The formative-only decision, and the lateral route

CBSE class XI's formative-only topics are **intro**: "met, not examined" is how §4.3 defines intro, and it stops them showing as gaps against a KSEAB or ICSE origin. If the lateral route ever adds `CBSE-2026-27@11-12` to its destination, these skills will get 0.5 rather than 0.30 for diploma students, because no diploma syllabus covers them: `FUN.OPS.COMPOSE`, `TRIG.INV.EQUATIONS`, `CPX.ALGEBRA.QUADRATIC`, `S3.SPACE.SECTION`, `SEQ.PATTERN.SIGMA`, `FUN.EXPLOG.DEFINITION` (and for C-20 students also `CPX.FORM.POLAR`, `CPX.FORM.MODULUS-ARGUMENT`, `LIM.EVAL.EXP-LOG`, `FUN.EXPLOG.EXPONENTIAL`). The chain rule is unaffected (core in XII). If the lateral route needs them as gaps, the cleaner fix is a goal unit in VTU-2025 or a per-route override, not a different CBSE depth.
