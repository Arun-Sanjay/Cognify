# Faculty review: scoring key for the gold sample

**For whoever collects and scores the forms. Don't give this file to reviewers**: [faculty-review-sample.md](faculty-review-sample.md) is the blind form.

Sample `gold-v1`, 150 pairs, drawn on 2026-11-13 from graph build `sha256:7dce2736600b0e9e28351e07d3f5c31fde32de1dc5e54de74d0331b7fabb42ef` (graph v1 after pass c). If the graph changes before the review, keep this key: it records what the graph said when the sample was drawn.

## How the sample was drawn

The 844 edges in the build were split into cells by how many of the three passes proposed them and how strong they are. Two control cells add pairs the graph says are *not* direct prerequisites, so that kappa has both kinds of answer to work with. Within each cell, the school and engineering layers get seats in proportion to their size (largest remainder), and the edges are taken in the order of sha256(`gold-v1|<skill>|<prerequisite>`), which is a fixed random order anyone can recompute. The form's row order is sha256(`gold-v1|form|<skill>|<prerequisite>`) within each part.

| Cell | What it holds | Graph says | Population N | Sampled n | of which school | Weight N/n |
|---|---|---|---|---|---|---|
| A1 | a + b agree, essential, load-bearing (reach ≥ 100) | E | 75 | 15 | 15 | 5.00 |
| A2 | a + b agree, essential, reach < 100 | E | 475 | 40 | 20 | 11.88 |
| A3 | a + b agree, helpful | H | 58 | 8 | 4 | 7.25 |
| B1 | two of three (pass c confirmed a one-pass edge), essential | E | 76 | 12 | 6 | 6.33 |
| B2 | two of three (pass c confirmed a one-pass edge), helpful | H | 65 | 10 | 4 | 6.50 |
| C1 | one of three (pass c said no), essential: every one | E | 20 | 20 | 11 | 1.00 |
| C2 | one of three (pass c said no), helpful | H | 75 | 15 | 7 | 5.00 |
| D1 | control: proposed by a pass but implied by a longer path (dropped as redundant) | I | 244 | 15 | 7 | 16.27 |
| D2 | control: same cluster, never proposed, no path either way | N | 402 | 15 | 7 | 26.80 |
| | **Total** | | 1,490 | 150 | 81 | |

"Load-bearing" means the edge lies under many skills: its reach is 1 + the number of skills that depend on its dependent skill, directly or through others. Cell C1 is every essential edge that only one pass of three proposed. The 244 implied pairs of D1 are edges a pass proposed that a longer chain already implies, so the build drops them; the graph's answer for them is **I**. D2 pairs share a cluster, the prerequisite is from the same or an earlier grade, no pass proposed the pair in either direction, there is no path between them, and they aren't listed as alternatives (relates_to). The graph's answer for them is **N**.

## Scoring

1. **Read each mark as a direct-prerequisite verdict.** E or H is *yes*; I, N and R are *no*; ? is left out. The graph's answer is *yes* for cells A1–C2 and *no* for D1 and D2. For the three-way comparison, the categories are E, H and *no*.
2. **Agreement between two reviewers of the same part.** Cohen's kappa on the yes/no verdict and on E/H/no, over the rows both marked (not ?). This is the inter-rater figure plan §4.4 asks for.
3. **Agreement between each reviewer and the graph.** Cohen's kappa on yes/no over all their rows. Because the cells were sampled at different rates, this is the kappa *of the sample*. For a population figure, weight each row by its cell's N/n.
4. **Precision of essential edges (target ≥ 0.9).** Over the rows the graph calls essential (cells A1, A2, B1 and C1, n = 87), strict precision is the share marked E, and lenient precision the share marked E or H. The estimate for all 646 essential edges weights each cell by N: Σ N·p / Σ N, with N = 75 (A1), 475 (A2), 76 (B1), 20 (C1). At a true precision of 0.9, this weighted estimate has a 95% interval of about ±0.07. That allows for the cells' sampling rates and for C1 being a census, so an estimate below 0.83 means the target is missed.
5. **Does conf mean anything?** Compare the yes rate of cells A (both first passes), B (two of three) and C (one of three). If conf 0.9 edges aren't confirmed clearly more often than conf 0.5 ones, the learner model's conf scaling (plan §6.2) is doing nothing useful.
6. **Missed and indirect edges.** D2 rows marked E or H are edges every pass missed. D1 rows marked E or H mean either the reviewer wants the direct link or the chain in between is wrong; the chain is in the table below.
7. **After scoring**, the two reviewers of each part settle their differences. Their agreed answer is the gold label, and it goes back into the graph: an edge both reviewers reject is deleted, a strength they change is changed, and every skill they checked gets `reviewed_by`.

## The key

Reach is blank for the control cells. Passes: a = the skill authors, b = the independent second pass, c = the blind third pass on the disputed edges.

| # | Part | Cell | Skill | Needs | Graph | conf | Passes | Reach | Chain (D1) |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 1 | A1 | `NUM.REAL.RATIONAL` | `NUM.FRAC.ADD` | E | 0.9 | a + b | 272 |  |
| 2 | 1 | B2 | `GEOM.SHAPE.PYTHAGORAS` | `EALG.EXPR.SUBSTITUTE` | H | 0.9 | a + c | 230 |  |
| 3 | 1 | C2 | `EALG.LINEQ.WORD` | `EALG.EXPR.SUBSTITUTE` | H | 0.5 | a | 216 |  |
| 4 | 1 | A1 | `ALG.LINSYS.GRAPH` | `CG.PLANE.PLOT` | E | 0.9 | a + b | 211 |  |
| 5 | 1 | C2 | `FUN.OPS.COMPOSE` | `EALG.EXPR.RATIONAL` | H | 0.5 | b | 122 |  |
| 6 | 1 | A1 | `FUN.EXPLOG.DEFINITION` | `FUN.EXPLOG.EXPONENTIAL` | E | 0.9 | a + b | 126 |  |
| 7 | 1 | C1 | `MAT.BASIC.MULTIPLY` | `MAT.BASIC.ADD-SCALE` | E | 0.5 | a | 27 |  |
| 8 | 1 | A2 | `INT.AREA.UNDER-CURVE` | `INT.DEF.EVALUATE` | E | 0.9 | a + b | 11 |  |
| 9 | 1 | A2 | `ALG.LINSYS.CONSISTENCY` | `ALG.LINSYS.GRAPH` | E | 0.9 | a + b | 19 |  |
| 10 | 1 | C2 | `ALG.QUAD.DISCRIMINANT` | `ALG.QUAD.FACTOR` | H | 0.5 | b | 5 |  |
| 11 | 1 | A1 | `MENS.AREA.SECTOR` | `NUM.RATIO.PROPORTION` | E | 0.9 | a + b | 199 |  |
| 12 | 1 | A2 | `MAT.DET.ORDER-3` | `MAT.DET.COFACTORS` | E | 0.9 | a + b | 46 |  |
| 13 | 1 | A3 | `VEC.ALGEBRA.SECTION` | `CG.PLANE.SECTION` | H | 0.9 | a + b | 1 |  |
| 14 | 1 | D2 | `DIF.APPLY.EXTREMA` | `DIF.APPLY.RATES` | N |  | none |  |  |
| 15 | 1 | A1 | `ALG.QUAD.FACTOR` | `EALG.FACTOR.TRINOMIAL` | E | 0.9 | a + b | 143 |  |
| 16 | 1 | C1 | `CPX.ALGEBRA.QUADRATIC` | `CPX.ALGEBRA.ARITHMETIC` | E | 0.5 | a | 10 |  |
| 17 | 1 | A2 | `MENS.SOLID.PRISMS` | `MENS.AREA.CIRCLE` | E | 0.9 | a + b | 70 |  |
| 18 | 1 | D1 | `TRIG.ID.COMPOUND` | `TRIG.CIRCLE.SIGNS` | I |  | b |  | `TRIG.ID.COMPOUND` → `TRIG.CIRCLE.ALLIED` → `TRIG.CIRCLE.SIGNS` |
| 19 | 1 | B2 | `INT.DEF.PROPERTIES` | `FUN.GRAPH.PIECEWISE` | H | 0.9 | b + c | 19 |  |
| 20 | 1 | C2 | `S3.SPACE.COORDINATES` | `MENS.SOLID.PRISMS` | H | 0.5 | b | 52 |  |
| 21 | 1 | A2 | `SEQ.PROG.GP-TERM` | `NUM.POW.LAWS` | E | 0.9 | a + b | 5 |  |
| 22 | 1 | A1 | `DIF.IDEA.EXP-LOG` | `FUN.EXPLOG.NATURAL` | E | 0.9 | a + b | 117 |  |
| 23 | 1 | D1 | `EALG.LINEQ.SOLVE` | `NUM.FACT.HCF-LCM` | I |  | b |  | `EALG.LINEQ.SOLVE` → `NUM.FRAC.ADD` → `NUM.FACT.HCF-LCM` |
| 24 | 1 | A2 | `INT.DEF.SUBSTITUTION` | `INT.DEF.EVALUATE` | E | 0.9 | a + b | 6 |  |
| 25 | 1 | D2 | `LIM.EVAL.RATIONALISE` | `LIM.EVAL.EXP-LOG` | N |  | none |  |  |
| 26 | 1 | D2 | `INT.METHOD.PARTIAL-FRACTIONS` | `INT.METHOD.PARTS` | N |  | none |  |  |
| 27 | 1 | C1 | `SEQ.PATTERN.SIGMA` | `SEQ.PROG.AP-SUM` | E | 0.5 | a | 16 |  |
| 28 | 1 | A2 | `LIM.CONT.POINT` | `FUN.GRAPH.PIECEWISE` | E | 0.9 | a + b | 6 |  |
| 29 | 1 | B1 | `INT.AREA.UNDER-CURVE` | `ALG.INEQ.SIGN-CHART` | E | 0.9 | a + c | 11 |  |
| 30 | 1 | A2 | `DIF.IDEA.FIRST-PRINCIPLES` | `LIM.EVAL.RATIONALISE` | E | 0.9 | a + b | 3 |  |
| 31 | 1 | D1 | `INT.INDEF.REWRITE` | `EALG.EXPR.RATIONAL` | I |  | b |  | `INT.INDEF.REWRITE` → `INT.INDEF.STANDARD` → `DIF.IDEA.EXP-LOG` → `DIF.IDEA.STANDARD` → `DIF.IDEA.MEANING` → `CG.LINE.SLOPE` → `ALG.LINSYS.GRAPH` → `EALG.LINEQ.REARRANGE` → `EALG.EXPR.RATIONAL` |
| 32 | 1 | A2 | `CPX.FORM.EXPONENTIAL` | `CPX.FORM.POLAR` | E | 0.9 | a + b | 10 |  |
| 33 | 1 | A2 | `ALG.PFRAC.REPEATED` | `ALG.PFRAC.LINEAR` | E | 0.9 | a + b | 6 |  |
| 34 | 1 | A2 | `PROB.BASIC.EMPIRICAL` | `DATA.REP.FREQUENCY` | E | 0.9 | a + b | 1 |  |
| 35 | 1 | A1 | `TRIG.CIRCLE.RADIAN` | `MENS.AREA.SECTOR` | E | 0.9 | a + b | 198 |  |
| 36 | 1 | B1 | `FUN.REL.ONE-ONE-ONTO` | `EALG.LINEQ.REARRANGE` | E | 0.9 | b + c | 13 |  |
| 37 | 1 | D1 | `TRIG.ID.COMPOUND` | `TRIG.RATIO.STANDARD-ANGLES` | I |  | b |  | `TRIG.ID.COMPOUND` → `TRIG.CIRCLE.ALLIED` → `TRIG.RATIO.STANDARD-ANGLES` |
| 38 | 1 | A2 | `DIF.APPLY.TANGENT-NORMAL` | `DIF.RULE.LINEARITY` | E | 0.9 | a + b | 7 |  |
| 39 | 1 | C1 | `TRIG.ID.COMPOUND` | `TRIG.CIRCLE.ALLIED` | E | 0.5 | a | 61 |  |
| 40 | 1 | D2 | `LIM.EVAL.EXP-LOG` | `LIM.EVAL.FACTORISE` | N |  | none |  |  |
| 41 | 1 | A1 | `FUN.GRAPH.STANDARD` | `FUN.REL.FUNCTION` | E | 0.9 | a + b | 170 |  |
| 42 | 1 | A2 | `S3.LINE.ANGLE` | `VEC.PRODUCT.DOT` | E | 0.9 | a + b | 1 |  |
| 43 | 1 | B1 | `NUM.REAL.DECIMAL-EXPANSION` | `EALG.LINEQ.SOLVE` | E | 0.9 | b + c | 5 |  |
| 44 | 1 | C1 | `VEC.ALGEBRA.DEFINE` | `CG.PLANE.DISTANCE` | E | 0.5 | a | 45 |  |
| 45 | 1 | C1 | `VEC.ALGEBRA.ADD-SCALE` | `ALG.LINSYS.SOLVE-PAIR` | E | 0.5 | b | 35 |  |
| 46 | 1 | C2 | `NUM.DEC.OPERATIONS` | `NUM.INT.OPS` | H | 0.5 | a | 248 |  |
| 47 | 1 | A1 | `NUM.FRAC.MULTIPLY-DIVIDE` | `NUM.FRAC.EQUIVALENT` | E | 0.9 | a + b | 375 |  |
| 48 | 1 | B2 | `EALG.FACTOR.CUBE-IDENTITIES` | `NUM.POW.ROOTS` | H | 0.9 | a + c | 19 |  |
| 49 | 1 | D2 | `DATA.REP.BOXPLOT` | `DATA.REP.GRAPHS` | N |  | none |  |  |
| 50 | 1 | D1 | `TRIG.ID.PYTHAGOREAN` | `GEOM.SHAPE.PYTHAGORAS` | I |  | b |  | `TRIG.ID.PYTHAGOREAN` → `TRIG.RATIO.DEFINE` → `GEOM.SHAPE.PYTHAGORAS` |
| 51 | 1 | A3 | `ALG.LINSYS.CONSISTENCY` | `NUM.RATIO.PROPORTION` | H | 0.9 | a + b | 19 |  |
| 52 | 1 | A3 | `DATA.REP.STEM-LEAF` | `DATA.REP.FREQUENCY` | H | 0.9 | a + b | 1 |  |
| 53 | 1 | C1 | `TRIG.CIRCLE.UNIT` | `TRIG.RATIO.STANDARD-ANGLES` | E | 0.5 | a | 197 |  |
| 54 | 1 | D1 | `SEQ.PATTERN.SIGMA` | `EALG.FACTOR.COMMON` | I |  | b |  | `SEQ.PATTERN.SIGMA` → `SEQ.PROG.AP-SUM` → `ALG.QUAD.FACTOR` → `EALG.FACTOR.TRINOMIAL` → `EALG.FACTOR.COMMON` |
| 55 | 1 | C1 | `VEC.ALGEBRA.DEFINE` | `S3.SPACE.COORDINATES` | E | 0.5 | b | 45 |  |
| 56 | 1 | C2 | `TRIG.ID.TRIPLE` | `EALG.FACTOR.CUBE-IDENTITIES` | H | 0.5 | a | 4 |  |
| 57 | 1 | A1 | `TRIG.RATIO.DEFINE` | `GEOM.SHAPE.SIMILAR` | E | 0.9 | a + b | 203 |  |
| 58 | 1 | A2 | `MENS.SOLID.COMBINED` | `MENS.SOLID.ROUND` | E | 0.9 | a + b | 1 |  |
| 59 | 1 | D2 | `DIF.FORM.INVERSE-TRIG` | `DIF.FORM.PARAMETRIC` | N |  | none |  |  |
| 60 | 1 | A2 | `INT.FORMS.ROOTS` | `INT.FORMS.QUADRATIC` | E | 0.9 | a + b | 1 |  |
| 61 | 1 | B2 | `PROB.COND.CONDITIONAL` | `NUM.FRAC.MULTIPLY-DIVIDE` | H | 0.9 | a + c | 4 |  |
| 62 | 1 | A2 | `CG.CONIC.CIRCLE` | `ALG.QUAD.COMPLETE-SQUARE` | E | 0.9 | a + b | 34 |  |
| 63 | 1 | A1 | `TRIG.CIRCLE.ALLIED` | `TRIG.CIRCLE.SIGNS` | E | 0.9 | a + b | 195 |  |
| 64 | 1 | A2 | `TRIG.ID.DOUBLE` | `TRIG.ID.COMPOUND` | E | 0.9 | a + b | 56 |  |
| 65 | 1 | A2 | `FUN.SET.OPERATIONS` | `FUN.SET.NOTATION` | E | 0.9 | a + b | 7 |  |
| 66 | 1 | C1 | `TRIG.RATIO.DEFINE` | `GEOM.SHAPE.PYTHAGORAS` | E | 0.5 | a | 203 |  |
| 67 | 1 | A2 | `CG.PLANE.DISTANCE` | `GEOM.SHAPE.PYTHAGORAS` | E | 0.9 | a + b | 88 |  |
| 68 | 1 | D2 | `EALG.EXPR.EXPAND` | `EALG.EXPR.SUBSTITUTE` | N |  | none |  |  |
| 69 | 1 | B1 | `VEC.PRODUCT.DOT` | `TRIG.CIRCLE.ALLIED` | E | 0.9 | b + c | 20 |  |
| 70 | 1 | D1 | `FUN.GRAPH.EVEN-ODD` | `FUN.REL.FUNCTION` | I |  | b |  | `FUN.GRAPH.EVEN-ODD` → `FUN.GRAPH.STANDARD` → `FUN.REL.FUNCTION` |
| 71 | 1 | A2 | `VEC.ALGEBRA.SECTION` | `VEC.ALGEBRA.ADD-SCALE` | E | 0.9 | a + b | 1 |  |
| 72 | 1 | C2 | `CG.CONIC.REGIONS` | `ALG.INEQ.LINEAR` | H | 0.5 | a | 13 |  |
| 73 | 1 | B1 | `CG.PLANE.TRIANGLE-AREA` | `EALG.LINEQ.SOLVE` | E | 0.9 | b + c | 1 |  |
| 74 | 1 | A1 | `NUM.FACT.HCF-LCM` | `NUM.FACT.PRIME` | E | 0.9 | a + b | 353 |  |
| 75 | 1 | A1 | `NUM.REAL.RATIONAL` | `NUM.INT.OPS` | E | 0.9 | a + b | 272 |  |
| 76 | 1 | A1 | `FUN.OPS.COMPOSE` | `FUN.REL.FUNCTION` | E | 0.9 | a + b | 122 |  |
| 77 | 1 | C1 | `CPX.ALGEBRA.DEFINE` | `ALG.LINSYS.SOLVE-PAIR` | E | 0.5 | b | 18 |  |
| 78 | 1 | C1 | `DIF.RULE.QUOTIENT` | `DIF.RULE.PRODUCT` | E | 0.5 | a | 8 |  |
| 79 | 1 | A1 | `MENS.AREA.SECTOR` | `MENS.AREA.CIRCLE` | E | 0.9 | a + b | 199 |  |
| 80 | 1 | B1 | `LIM.EVAL.EXP-LOG` | `FUN.EXPLOG.NATURAL` | E | 0.9 | b + c | 5 |  |
| 81 | 1 | A3 | `DIF.APPLY.OPTIMISE` | `MENS.SOLID.PRISMS` | H | 0.9 | a + b | 2 |  |
| 82 | 2 | A2 | `PD.DERIV.HIGHER` | `PD.DERIV.FIRST` | E | 0.9 | a + b | 9 |  |
| 83 | 2 | A2 | `VCAL.INT.GAUSS` | `VCAL.INT.VOLUME` | E | 0.9 | a + b | 1 |  |
| 84 | 2 | D2 | `LAP.PROP.DIVIDE-T` | `LAP.PROP.DERIVATIVE-INTEGRAL` | N |  | none |  |  |
| 85 | 2 | B2 | `PDE.SEP.CLASSICAL` | `TRIG.ID.HYPERBOLIC` | H | 0.9 | b + c | 1 |  |
| 86 | 2 | B1 | `VCAL.INT.LINE` | `VCAL.CURVE.DERIVATIVE` | E | 0.9 | a + c | 3 |  |
| 87 | 2 | B2 | `LA.SOLVE.GAUSS-SEIDEL` | `NUM.INT.ABSOLUTE` | H | 0.9 | b + c | 1 |  |
| 88 | 2 | A2 | `LAP.INVERSE.CONVOLUTION` | `LAP.INVERSE.TABLE` | E | 0.9 | a + b | 1 |  |
| 89 | 2 | D1 | `ODE.CONST.PI-TRIG` | `EALG.FACTOR.SQUARE-IDENTITIES` | I |  | b |  | `ODE.CONST.PI-TRIG` → `ODE.CONST.CF-COMPLEX` → `ODE.CONST.CF-REAL` → `ALG.QUAD.FACTOR` → `EALG.FACTOR.SQUARE-IDENTITIES` |
| 90 | 2 | C1 | `LA.NUMERIC.JACOBI` | `TRIG.ID.DOUBLE` | E | 0.5 | a | 1 |  |
| 91 | 2 | D1 | `NM.DIFF.NEWTON-FORWARD` | `EALG.EXPR.EXPAND` | I |  | b |  | `NM.DIFF.NEWTON-FORWARD` → `CMB.COUNT.COMBINATIONS` → `CMB.COUNT.PERMUTATIONS` → `CMB.COUNT.FACTORIAL` → `ALG.QUAD.FACTOR` → `EALG.FACTOR.SQUARE-IDENTITIES` → `EALG.EXPR.EXPAND` |
| 92 | 2 | C1 | `NM.QUAD.WEDDLE` | `NM.QUAD.SIMPSON-EIGHTH` | E | 0.5 | b | 1 |  |
| 93 | 2 | A2 | `VCAL.GRAD.GRADIENT` | `PD.DERIV.FIRST` | E | 0.9 | a + b | 12 |  |
| 94 | 2 | C1 | `NM.ODE.MILNE` | `NM.QUAD.SIMPSON-THIRD` | E | 0.5 | a | 1 |  |
| 95 | 2 | D1 | `ODE.NONLINEAR.CLAIRAUT` | `DIF.FORM.IMPLICIT` | I |  | b |  | `ODE.NONLINEAR.CLAIRAUT` → `ODE.BASIC.FORM` → `DIF.FORM.IMPLICIT` |
| 96 | 2 | D1 | `ODE.EXACT.TEST-SOLVE` | `ODE.BASIC.ORDER-DEGREE` | I |  | b |  | `ODE.EXACT.TEST-SOLVE` → `ODE.BASIC.SEPARABLE` → `ODE.BASIC.ORDER-DEGREE` |
| 97 | 2 | A3 | `VCAL.INT.GAUSS` | `VCAL.INT.SURFACE` | H | 0.9 | a + b | 1 |  |
| 98 | 2 | B1 | `LAP.PROP.DIVIDE-T` | `INT.FORMS.QUADRATIC` | E | 0.9 | b + c | 1 |  |
| 99 | 2 | B2 | `ODE.EXACT.INTEGRATING-FACTOR` | `ODE.BASIC.LINEAR` | H | 0.9 | b + c | 1 |  |
| 100 | 2 | D2 | `VCAL.DIVCURL.LAPLACIAN` | `VCAL.DIVCURL.CURL` | N |  | none |  |  |
| 101 | 2 | A3 | `NM.ROOT.NEWTON-RAPHSON` | `NM.ROOT.BISECTION` | H | 0.9 | a + b | 1 |  |
| 102 | 2 | A2 | `POL.TANGENT.PEDAL` | `POL.TANGENT.ANGLE` | E | 0.9 | a + b | 2 |  |
| 103 | 2 | A2 | `LA.MAP.ALGEBRA` | `MAT.INV.INVERSE` | E | 0.9 | a + b | 1 |  |
| 104 | 2 | D2 | `TRIG.ID.HYPERBOLIC` | `TRIG.ID.TRIPLE` | N |  | none |  |  |
| 105 | 2 | A2 | `VCAL.GRAD.FIELDS` | `FUN.REL.FUNCTION` | E | 0.9 | a + b | 16 |  |
| 106 | 2 | A2 | `LAP.BASIC.LINEARITY-SCALING` | `TRIG.ID.SUM-PRODUCT` | E | 0.9 | a + b | 12 |  |
| 107 | 2 | C2 | `MI.APPLY.CENTROID` | `INT.DEF.PROPERTIES` | H | 0.5 | b | 1 |  |
| 108 | 2 | D2 | `LAP.PROP.FIRST-SHIFT` | `LAP.PROP.MULTIPLY-T` | N |  | none |  |  |
| 109 | 2 | B1 | `PDE.FORM.DIRECT` | `PD.DERIV.HIGHER` | E | 0.9 | b + c | 1 |  |
| 110 | 2 | C1 | `LA.SOLVE.GAUSS-SEIDEL` | `EALG.EXPR.SUBSTITUTE` | E | 0.5 | b | 1 |  |
| 111 | 2 | D1 | `NM.ROOT.BISECTION` | `TRIG.CIRCLE.RADIAN` | I |  | b |  | `NM.ROOT.BISECTION` → `LIM.CONT.POINT` → `LIM.EVAL.TRIG` → `TRIG.CIRCLE.RADIAN` |
| 112 | 2 | C1 | `ODE.EXACT.TEST-SOLVE` | `ODE.BASIC.SEPARABLE` | E | 0.5 | a | 2 |  |
| 113 | 2 | A2 | `MI.ITERATED.TRIPLE` | `MI.ITERATED.DOUBLE` | E | 0.9 | a + b | 5 |  |
| 114 | 2 | C1 | `VCAL.CURVILINEAR.TRANSFORM` | `S3.SPACE.SURFACES` | E | 0.5 | b | 3 |  |
| 115 | 2 | A2 | `VCAL.INT.GREEN` | `VCAL.INT.LINE` | E | 0.9 | a + b | 2 |  |
| 116 | 2 | C2 | `INT.SPECIAL.GAMMA` | `CMB.COUNT.PERMUTATIONS` | H | 0.5 | a | 2 |  |
| 117 | 2 | B1 | `LAP.PROP.DIVIDE-T` | `LAP.BASIC.LINEARITY-SCALING` | E | 0.9 | a + c | 1 |  |
| 118 | 2 | B2 | `ODE.EXACT.ORTHOGONAL` | `POL.TANGENT.INTERSECTION` | H | 0.9 | b + c | 1 |  |
| 119 | 2 | C2 | `MI.ITERATED.DOUBLE` | `PD.DERIV.FIRST` | H | 0.5 | b | 14 |  |
| 120 | 2 | D1 | `LAP.PROP.MULTIPLY-T` | `LAP.BASIC.TABLE` | I |  | b |  | `LAP.PROP.MULTIPLY-T` → `LAP.BASIC.LINEARITY-SCALING` → `LAP.BASIC.TABLE` |
| 121 | 2 | A2 | `NM.ODE.ADAMS-BASHFORTH` | `NM.ODE.MODIFIED-EULER` | E | 0.9 | a + b | 1 |  |
| 122 | 2 | A2 | `POL.CURVATURE.PEDAL` | `POL.CURVATURE.CARTESIAN` | E | 0.9 | a + b | 1 |  |
| 123 | 2 | A2 | `NM.DIFF.DERIVATIVES` | `NM.DIFF.NEWTON-BACKWARD` | E | 0.9 | a + b | 1 |  |
| 124 | 2 | D2 | `PDE.SEP.CLASSICAL` | `PDE.SEP.DERIVE` | N |  | none |  |  |
| 125 | 2 | A3 | `VCAL.DIVCURL.DIVERGENCE` | `VEC.PRODUCT.DOT` | H | 0.9 | a + b | 5 |  |
| 126 | 2 | C2 | `NT.DIV.GCD` | `EALG.LINEQ.REARRANGE` | H | 0.5 | b | 8 |  |
| 127 | 2 | C1 | `LA.NUMERIC.JACOBI` | `LA.EIGEN.PROPERTIES` | E | 0.5 | b | 1 |  |
| 128 | 2 | C2 | `NM.ODE.MILNE` | `NM.ODE.RUNGE-KUTTA` | H | 0.5 | a | 1 |  |
| 129 | 2 | A2 | `PD.DERIV.FIRST` | `DIF.RULE.CHAIN` | E | 0.9 | a + b | 42 |  |
| 130 | 2 | C1 | `LA.MAP.LINEARITY` | `LA.SPACE.SUBSPACE` | E | 0.5 | a | 4 |  |
| 131 | 2 | C2 | `LA.EIGEN.DIAGONALISE` | `LA.SPACE.INDEPENDENCE` | H | 0.5 | a | 1 |  |
| 132 | 2 | A2 | `DATA.FIT.EXP-POWER` | `DATA.FIT.LINE` | E | 0.9 | a + b | 1 |  |
| 133 | 2 | D2 | `ODE.EXACT.INTEGRATING-FACTOR` | `ODE.EXACT.ORTHOGONAL` | N |  | none |  |  |
| 134 | 2 | B1 | `PDE.FORM.FUNCTIONS` | `PD.DERIV.CHAIN` | E | 0.9 | a + c | 2 |  |
| 135 | 2 | B2 | `VCAL.CURVE.DERIVATIVE` | `VEC.PRODUCT.CROSS` | H | 0.9 | b + c | 5 |  |
| 136 | 2 | D1 | `VCAL.CURVE.MOTION` | `DIF.RULE.SECOND` | I |  | a |  | `VCAL.CURVE.MOTION` → `DIF.APPLY.MOTION` → `DIF.RULE.SECOND` |
| 137 | 2 | C1 | `POL.CURVATURE.POLAR` | `POL.COORD.CURVES` | E | 0.5 | a | 1 |  |
| 138 | 2 | A2 | `NT.CONG.RSA` | `NT.CONG.INVERSE` | E | 0.9 | a + b | 1 |  |
| 139 | 2 | A2 | `LAP.INVERSE.TABLE` | `LAP.PROP.FIRST-SHIFT` | E | 0.9 | a + b | 5 |  |
| 140 | 2 | A3 | `VCAL.DIVCURL.MEANING` | `VCAL.GRAD.DIRECTIONAL` | H | 0.9 | a + b | 1 |  |
| 141 | 2 | B2 | `LA.SPACE.SPAN` | `LA.SOLVE.GAUSS` | H | 0.9 | a + c | 8 |  |
| 142 | 2 | A2 | `LA.SPACE.ROW-COLUMN` | `LA.SPACE.BASIS` | E | 0.9 | a + b | 2 |  |
| 143 | 2 | D2 | `NT.CONG.LINEAR` | `NT.CONG.EULER-FERMAT` | N |  | none |  |  |
| 144 | 2 | D1 | `VCAL.DIVCURL.POTENTIAL` | `VCAL.GRAD.GRADIENT` | I |  | b |  | `VCAL.DIVCURL.POTENTIAL` → `VCAL.DIVCURL.CURL` → `VCAL.GRAD.GRADIENT` |
| 145 | 2 | B1 | `NM.DIFF.NEWTON-BACKWARD` | `NM.DIFF.NEWTON-FORWARD` | E | 0.9 | b + c | 3 |  |
| 146 | 2 | C2 | `LA.SYS.CONSISTENCY` | `MAT.BASIC.MULTIPLY` | H | 0.5 | a | 17 |  |
| 147 | 2 | D2 | `PD.APPLY.TAYLOR-2VAR` | `PD.APPLY.EXTREMA` | N |  | none |  |  |
| 148 | 2 | C2 | `LA.SPACE.INNER-PRODUCT` | `VEC.PRODUCT.CROSS` | H | 0.5 | b | 1 |  |
| 149 | 2 | A2 | `LAP.SPECIAL.PERIODIC` | `INT.METHOD.PARTS-REPEATED` | E | 0.9 | a + b | 1 |  |
| 150 | 2 | A2 | `VCAL.CURVILINEAR.SCALE-FACTORS` | `PD.DERIV.FIRST` | E | 0.9 | a + b | 2 |  |
