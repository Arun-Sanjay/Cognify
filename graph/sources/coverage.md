# Coverage: curriculum units → skills (graph v1, lateral-entry route)

First written 2026-11-13 with the skeleton, as the starting point for the mappings. Brought up to date the same day, once the six strand files were full and the diploma and BE mappings were written: the unit tables below are now **generated from `graph/src/mappings/*.yaml`**, so they say exactly what the mappings say. The mapping files are the source of truth; each has a header with its depth conventions and the open questions. The CBSE table near the end is the skeleton's original reference and is not regenerated here.

## Mapping status

| Framework | File | Units | Covers (core / intro) | Distinct skills | Status |
|---|---|---|---|---|---|
| DTE-C20 | `src/mappings/DTE-C20.yaml` | 19 | 153 (133 / 20) | 62 | **Mapped.** 20SC01T original 2020-21 (5 units), its 2024-25 revision (5, on record), 20SC02P units 2-3, DCET 2023 (7) |
| DTE-C25 | `src/mappings/DTE-C25.yaml` | 11 | 78 (61 / 17) | 78 | **Mapped.** 25SC11I (5 topics and a practice unit), 25SC21I (5) |
| VTU-2025 | `src/mappings/VTU-2025.yaml` | 50 | 405 (376 / 29) | 143 | **Mapped.** 1BMAT{S,E,M,C}101 and 201 (8 courses × 5 modules), 1BMATDIP310 and 1BMATDIP410 (5 each) |
| RVCE-2025 | `src/mappings/RVCE-2025.yaml` | 43 | 366 (357 / 9) | 119 | **Mapped, provisional.** MA211TA-TD and MA221TA-TD (8 × 5), MAT149AT stand-in (3) |
| School frameworks | `src/mappings/CBSE-*.yaml`, `CISCE-*`, `KSEAB-*`, `KA-STATE-*` | | | | Written by the school-mappings pass; see those files |

No unit is mapped at `extended`. Together the four post-school files cover 264 of the 404 skills; the other 140 are school skills the BE syllabi assume (see "Skills no diploma or BE unit covers").

**Semesters are route bounds** (graph/README.md "Routes"): `VTU-2025@1-2` is the eight first-year courses, `VTU-2025@3-4` is Additional Mathematics I and II alone; `RVCE-2025@1-2` is MA211T*/MA221T*, `RVCE-2025@4` the MAT149AT stand-in; `DTE-C20@1-2` leaves out the DCET units (semester 6), which add nothing. A bound can't separate the original 20SC01T from its revision (both semester I or II), and no bound picks out one stream.

## The skills at a glance

| File | Skills | Clusters | What it holds |
|---|---|---|---|
| foundations | 74 | 22 | Classes 5–10 number, early algebra, basic geometry, mensuration; the data → statistics strand to BE (RVCE) and probability to Bayes (VTU Additional Maths II) |
| algebra | 71 | 18 | Polynomials, equations, inequalities, partial fractions, sequences, sets/relations/functions, exponentials and logs, counting and binomial, school/diploma matrices and determinants, BE number theory (RVCE CS stream) |
| trigonometry | 52 | 13 | Trigonometry, inverse and hyperbolic functions, complex numbers, polar coordinates and curves, curvature, Laplace transforms |
| geometry | 63 | 14 | Cartesian plane, lines, conics, 3D, vectors, multiple integrals, vector calculus, curvilinear coordinates |
| calculus | 70 | 19 | Limits, continuity, differentiation, integration, series and L'Hôpital, reduction formulae, Beta/Gamma, partial differentiation, PDEs |
| engineering | 74 | 18 | BE linear algebra (rank onwards, vector spaces, transformations, numerical linear algebra), ODEs (class 12 to BE), numerical methods |
| **Total** | **404** | **104** | 30 strands; 65 gateway skills; 6 diploma-only skills (MAT.INV.CRAMER, INT.AREA.REVOLUTION, VEC.PRODUCT.WORK, DATA.REP.STEM-LEAF, DATA.REP.BOXPLOT, DATA.DISP.QUARTILE); 7 `foundation-root` starting points (NUM.INT.OPS, NUM.FRAC.EQUIVALENT, NUM.FACT.PRIME, GEOM.ANGLE.PAIRS, MENS.AREA.POLYGONS, DATA.REP.FREQUENCY, PROB.BASIC.SAMPLE-SPACE) |

All 404 skills are full (none is a stub) as of commit 3c13f08.

**Why the split differs from the suggested one.** The BE layer alone is about 155 skills across eight VTU and eight RVCE course variants, far more than one author file of 50–75. So each BE topic went to the author whose school material it grows out of: vector calculus and multiple integrals to geometry (with vectors and regions), single-variable BE calculus and partial differentiation to calculus, statistics and probability to foundations (where the data strand starts in class 7), number theory to algebra, and polar curves, curvature and Laplace transforms to trigonometry (otherwise the smallest file, and both lean on its trigonometric, periodic and complex-exponential material). School matrices and determinants sit in algebra, as CBSE files them; engineering keeps linear algebra from rank onwards, ODEs and numerical methods. A file is only an author group: the Map screen groups by strand and grade, and `requires` may point at any file.

**Strands** (declared once each): foundations NUM, EALG, GEOM, MENS, DATA, PROB · algebra ALG, SEQ, FUN, CMB, MAT, NT · trigonometry TRIG, CPX, POL, LAP · geometry CG, S3, VEC, MI, VCAL · calculus LIM, DIF, INT, SER, PD, PDE · engineering LA, ODE, NM.

### Skills the authors added after the skeleton, and where they are mapped

| Skill | Added by | Mapped |
|---|---|---|
| CMB.COUNT.FACTORIAL | algebra | no post-school unit (an ancestor of series, gamma and Newton's formulas) |
| MAT.DET.PROPERTIES | algebra | no unit anywhere (an ancestor of eigenvalue properties and row reduction; confidence 0.5) |
| DIF.IDEA.EXP-LOG | calculus (split from STANDARD) | core in 20SC01T U4 (both versions), DCET EM IV and 25SC21I U2: diplomas list these derivatives |
| DIF.APPLY.MOTION | calculus (split from RATES) | core in every diploma "rate measure" unit; DIF.APPLY.RATES (related rates) is now covered by no diploma or BE unit |
| INT.DEF.IMPROPER | calculus | no unit anywhere (an ancestor of the gamma function and the Laplace definition) |
| NUM.POW.SCIENTIFIC | foundations | intro in 1BMATS201 M1 (errors) |
| DATA.REP.STEM-LEAF | foundations (split from BOXPLOT) | core in 20SC02P U2 and DCET SA II |
| LAP.INVERSE.LOG-ARCTAN | trigonometry | core in 1BMATE201 M5, MA221TA IV and MA221TD III |
| ODE.BASIC.FORM | engineering | no unit anywhere (an ancestor of orthogonal trajectories and Clairaut's equation) |
| NM.ODE.EULER | engineering | intro in every VTU unit with modified Euler (1BMATS201 M5, 1BMAT{E,M,C}201 numerical ODE modules, 1BMATDIP410 M4) |

## How depth was decided

`core` is taught and examined; `intro` is met but not mastered (graph/README.md). In practice:

- **intro** where a blow-up or session plan says a topic is not examined (VTU: linear first-order ODEs "already in PUC syllabus", Taylor series in one variable in the 101 courses, constructing integration limits in 1BMATE201, polar curves in 1BMATS101; C-20 revision: double- and triple-angle proofs); where a method appears only in a lab or practice list (Gauss–Seidel in 1BMATS101; spreadsheet and GeoGebra work in C-20/C-25); where a skill is used as a tool without being taught (Euler's method inside modified Euler, rounding in error analysis); and where a unit covers only a partial case of the graph's skill (a 2 × 2 characteristic equation with no 3 × 3 determinants; eigenvalues without eigenvectors; the intermediate value property without bisection steps).
- **core** for everything a syllabus names with problems, including "without proof" and "formulae only" topics, and Additional Mathematics topics examined by online MCQ.
- RVCE publishes no depth notes, so every named RVCE topic is core.

What the route priors make of it (checked on a scratch build with test routes; the real routes are the integrator's): on `[CBSE-2026-27@8-10, DTE-C20] → VTU-2025@1-2` the scope is 321 skills, 123 of them goals, with 122 gaps at 0.30; the only goal the diploma is credited with is LA.EIGEN.CHARACTERISTIC. The same route from DTE-C25 has 123 gaps. Without a class 10 origin, NUM.FACT.FTA (RVCE MA221TC) and PROB.BASIC.SAMPLE-SPACE (Additional Mathematics II) become false gaps, so lateral routes should start from class 10 as the README's example does.

## Goal courses: VTU-2025

Generated from `src/mappings/VTU-2025.yaml`. "as X" means the same skills at the same depths as unit X. A cluster named alone is covered in full at core.

| Unit | Title | Skills (core unless marked) |
|---|---|---|
| 1BMATS101.M1 | Calculus of several variables | PD.DERIV (FIRST, HIGHER, TOTAL, CHAIN); PD.APPLY (JACOBIAN, TAYLOR-2VAR, EXTREMA) |
| 1BMATS101.M2 | Vector differentiation and curvilinear coordinates | VCAL.GRAD (FIELDS, GRADIENT, DIRECTIONAL); VCAL.DIVCURL (DIVERGENCE, CURL, MEANING, POTENTIAL); VCAL.CURVILINEAR (TRANSFORM, SCALE-FACTORS); *intro:* POL.COORD (CONVERT, CURVES) |
| 1BMATS101.M3 | Linear systems, eigenvalues and eigenvectors | LA.ROW; LA.SYS (CONSISTENCY, NETWORK-FLOW); LA.SOLVE (GAUSS, GAUSS-JORDAN); LA.EIGEN (CHARACTERISTIC, VALUES-VECTORS, DIAGONALISE); *intro:* LA.SYS (HOMOGENEOUS); LA.SOLVE (GAUSS-SEIDEL) |
| 1BMATS101.M4 | Vector spaces | LA.SPACE |
| 1BMATS101.M5 | Linear transformations | LA.MAP |
| 1BMATE101.M1 | Polar curves and curvature | POL.COORD; POL.TANGENT; POL.CURVATURE (CARTESIAN, PARAMETRIC, POLAR, PEDAL) |
| 1BMATE101.M2 | Series, indeterminate forms and partial differentiation | SER.EXPAND (MACLAURIN); SER.INDET; PD.DERIV (FIRST, HIGHER, TOTAL, CHAIN); PD.APPLY (JACOBIAN, EXTREMA); *intro:* SER.EXPAND (TAYLOR) |
| 1BMATE101.M3 | First-order and non-linear differential equations | ODE.BASIC (BERNOULLI); ODE.EXACT; ODE.NONLINEAR; *intro:* ODE.BASIC (ORDER-DEGREE, LINEAR) |
| 1BMATE101.M4 | Higher-order linear differential equations | ODE.CONST (CF-REAL, CF-COMPLEX, PI-EXPONENTIAL, PI-TRIG, PI-POLYNOMIAL); ODE.VARIABLE |
| 1BMATE101.M5 | Linear algebra | LA.ROW; LA.SYS (CONSISTENCY, NETWORK-FLOW); LA.SOLVE (GAUSS, GAUSS-SEIDEL); LA.EIGEN (CHARACTERISTIC, VALUES-VECTORS); LA.NUMERIC (POWER-METHOD); *intro:* LA.SYS (HOMOGENEOUS) |
| 1BMATM101.M1 | Polar curves and curvature | as 1BMATE101.M1 |
| 1BMATM101.M2 | Series, indeterminate forms and partial differentiation | as 1BMATE101.M2 |
| 1BMATM101.M3 | First-order differential equations | ODE.BASIC (BERNOULLI); ODE.EXACT (INTEGRATING-FACTOR, ORTHOGONAL, MODELS); *intro:* ODE.BASIC (LINEAR); ODE.EXACT (TEST-SOLVE) |
| 1BMATM101.M4 | Rank, linear systems and the Gauss-Jordan inverse | LA.ROW; LA.SOLVE; LA.SYS (CONSISTENCY, NETWORK-FLOW); *intro:* LA.SYS (HOMOGENEOUS) |
| 1BMATM101.M5 | Eigenvalues, diagonalisation and matrix polynomials | LA.EIGEN (CHARACTERISTIC, VALUES-VECTORS, DIAGONALISE); LA.NUMERIC (POWER-METHOD); LA.ADVANCED |
| 1BMATC101.M1 | Polar curves and curvature | as 1BMATE101.M1 |
| 1BMATC101.M2 | Series, indeterminate forms and partial differentiation | as 1BMATE101.M2 |
| 1BMATC101.M3 | First-order differential equations | as 1BMATM101.M3 |
| 1BMATC101.M4 | Higher-order linear differential equations | as 1BMATE101.M4 |
| 1BMATC101.M5 | Linear algebra | as 1BMATE101.M5 |
| 1BMATS201.M1 | Errors and roots of equations | NM.ROOT; *intro:* NUM.DEC (ROUND); NUM.POW (SCIENTIFIC) |
| 1BMATS201.M2 | Numerical linear algebra | LA.NUMERIC; LA.SOLVE (GAUSS-SEIDEL, LU) |
| 1BMATS201.M3 | Interpolation | NM.DIFF (TABLES, NEWTON-FORWARD, NEWTON-BACKWARD); NM.INTERP |
| 1BMATS201.M4 | First- and higher-order differential equations | ODE.BASIC (BERNOULLI); ODE.EXACT (TEST-SOLVE, INTEGRATING-FACTOR); ODE.CONST (CF-REAL, CF-COMPLEX, PI-EXPONENTIAL, PI-TRIG, PI-POLYNOMIAL); *intro:* ODE.BASIC (LINEAR) |
| 1BMATS201.M5 | Numerical integration and numerical solution of ODEs | NM.QUAD; NM.ODE (TAYLOR, MODIFIED-EULER, RUNGE-KUTTA, MILNE); *intro:* NM.ODE (EULER) |
| 1BMATE201.M1 | Multiple integrals, beta and gamma functions | MI.ITERATED (DOUBLE, TRIPLE, CHANGE-ORDER, POLAR); MI.APPLY (AREA, VOLUME); INT.SPECIAL (GAMMA, BETA); *intro:* MI.ITERATED (LIMITS) |
| 1BMATE201.M2 | Vector calculus | VCAL.GRAD (FIELDS, GRADIENT, DIRECTIONAL); VCAL.DIVCURL (DIVERGENCE, CURL, MEANING, POTENTIAL); VCAL.INT (LINE, GREEN, STOKES) |
| 1BMATE201.M3 | Numerical methods for roots, interpolation and quadrature | NM.ROOT (REGULA-FALSI, NEWTON-RAPHSON); NM.DIFF (TABLES, NEWTON-FORWARD, NEWTON-BACKWARD); NM.INTERP (DIVIDED, LAGRANGE); NM.QUAD (TRAPEZOIDAL, SIMPSON-THIRD, SIMPSON-EIGHTH) |
| 1BMATE201.M4 | Numerical solution of initial-value problems | NM.ODE (TAYLOR, MODIFIED-EULER, RUNGE-KUTTA, MILNE, ADAMS-BASHFORTH); *intro:* NM.ODE (EULER) |
| 1BMATE201.M5 | Laplace transforms | LAP.BASIC; LAP.PROP; LAP.SPECIAL (PERIODIC, UNIT-STEP); LAP.INVERSE (TABLE, PARTIAL-FRACTIONS, LOG-ARCTAN, SOLVE-ODE); *intro:* LAP.INVERSE (CONVOLUTION) |
| 1BMATM201.M1 | Multiple integrals, beta and gamma functions | MI.ITERATED; MI.APPLY (AREA, VOLUME); INT.SPECIAL (GAMMA, BETA) |
| 1BMATM201.M2 | Higher-order linear differential equations | as 1BMATE101.M4 |
| 1BMATM201.M3 | Vector calculus | VCAL.GRAD (FIELDS, GRADIENT, DIRECTIONAL); VCAL.DIVCURL (DIVERGENCE, CURL, MEANING, POTENTIAL); VCAL.INT (LINE, SURFACE, GREEN, STOKES) |
| 1BMATM201.M4 | Numerical methods for roots, interpolation and quadrature | as 1BMATE201.M3 |
| 1BMATM201.M5 | Numerical solution of initial-value problems | as 1BMATE201.M4 |
| 1BMATC201.M1 | Multiple integrals, beta and gamma functions | as 1BMATM201.M1 |
| 1BMATC201.M2 | Partial differential equations | PDE.FORM (CONSTANTS, FUNCTIONS, DIRECT); PDE.SEP (METHOD, DERIVE) |
| 1BMATC201.M3 | Vector calculus | as 1BMATM201.M3 |
| 1BMATC201.M4 | Numerical methods for roots, interpolation and quadrature | as 1BMATE201.M3 |
| 1BMATC201.M5 | Numerical solution of initial-value problems | as 1BMATE201.M4 |
| 1BMATDIP310.M1 | Polar curves and indeterminate forms | POL.COORD; POL.TANGENT; SER.INDET |
| 1BMATDIP310.M2 | Partial differentiation and power series | PD.DERIV (FIRST, TOTAL, CHAIN); PD.APPLY (JACOBIAN); SER.EXPAND; *intro:* PD.DERIV (HIGHER) |
| 1BMATDIP310.M3 | Reduction formulae and multiple integrals | INT.SPECIAL (REDUCTION); MI.ITERATED (DOUBLE, TRIPLE); MI.APPLY (AREA) |
| 1BMATDIP310.M4 | Vector differentiation | VCAL.CURVE; VCAL.GRAD (FIELDS, GRADIENT); VCAL.DIVCURL (DIVERGENCE, CURL) |
| 1BMATDIP310.M5 | Linear algebra | LA.ROW; LA.SYS (CONSISTENCY); LA.SOLVE (GAUSS, GAUSS-SEIDEL); LA.EIGEN (CHARACTERISTIC, VALUES-VECTORS) |
| 1BMATDIP410.M1 | Higher-order linear differential equations | ODE.CONST |
| 1BMATDIP410.M2 | Non-linear differential equations | ODE.NONLINEAR; *intro:* ODE.BASIC (ORDER-DEGREE) |
| 1BMATDIP410.M3 | Interpolation and numerical integration | NM.DIFF (TABLES, NEWTON-FORWARD, NEWTON-BACKWARD); NM.INTERP (DIVIDED, LAGRANGE); NM.QUAD (TRAPEZOIDAL, SIMPSON-THIRD, SIMPSON-EIGHTH) |
| 1BMATDIP410.M4 | Roots of equations and numerical solution of ODEs | NM.ROOT (REGULA-FALSI, NEWTON-RAPHSON); NM.ODE (TAYLOR, MODIFIED-EULER, RUNGE-KUTTA); *intro:* NM.ODE (EULER) |
| 1BMATDIP410.M5 | Probability | PROB.BASIC (SAMPLE-SPACE, EVENTS, ADDITION); PROB.COND; *intro:* PROB.BASIC (CLASSICAL) |

## Goal courses: RVCE-2025 (provisional)

Generated from `src/mappings/RVCE-2025.yaml`.

| Unit | Title | Skills (core unless marked) |
|---|---|---|
| MA211TA.U1 | Elementary linear algebra | LA.ROW; LA.SYS (CONSISTENCY, HOMOGENEOUS); LA.SOLVE (GAUSS, GAUSS-JORDAN, GAUSS-SEIDEL); LA.EIGEN (CHARACTERISTIC, VALUES-VECTORS, PROPERTIES); LA.NUMERIC (POWER-METHOD) |
| MA211TA.U2 | Differential calculus | POL.COORD; POL.TANGENT (ANGLE); POL.CURVATURE (CARTESIAN, POLAR, PARAMETRIC, CENTRE); SER.EXPAND |
| MA211TA.U3 | Partial differentiation | PD.DERIV (FIRST, HIGHER, TOTAL, CHAIN); PD.APPLY (EXTREMA, LAGRANGE, JACOBIAN) |
| MA211TA.U4 | Multiple integrals | MI.ITERATED; MI.APPLY |
| MA211TA.U5 | Interpolation, numerical differentiation and quadrature | NM.DIFF; NM.INTERP (LAGRANGE); NM.QUAD (SIMPSON-THIRD, SIMPSON-EIGHTH, WEDDLE) |
| MA211TB.U1 | Elementary linear algebra | as MA211TA.U1 |
| MA211TB.U2 | Differential calculus | as MA211TA.U2 |
| MA211TB.U3 | Partial differentiation | as MA211TA.U3 |
| MA211TB.U4 | Multiple integrals | as MA211TA.U4 |
| MA211TB.U5 | Higher-order linear differential equations | ODE.CONST (CF-REAL, CF-COMPLEX, PI-EXPONENTIAL, PI-TRIG, PI-POLYNOMIAL); ODE.VARIABLE (PARAMETERS, CAUCHY, OSCILLATIONS) |
| MA211TC.U1 | Elementary linear algebra | as MA211TA.U1 |
| MA211TC.U2 | Differential calculus | as MA211TA.U2 |
| MA211TC.U3 | Partial differentiation | as MA211TA.U3 |
| MA211TC.U4 | Multiple integrals | as MA211TA.U4 |
| MA211TC.U5 | Statistics | DATA.MOMENT; DATA.DISP (VARIANCE); DATA.FIT; DATA.CORR; *intro:* DATA.CENT (GROUPED-MEAN) |
| MA211TD.U1 | Elementary linear algebra | as MA211TA.U1 |
| MA211TD.U2 | Partial differentiation | as MA211TA.U3 |
| MA211TD.U3 | Multiple integrals | as MA211TA.U4 |
| MA211TD.U4 | Higher-order linear differential equations | as MA211TB.U5 |
| MA211TD.U5 | Statistics | as MA211TC.U5 |
| MA221TA.U1 | Vector differentiation in Cartesian and curvilinear coordinates | VCAL.GRAD; VCAL.DIVCURL; VCAL.CURVILINEAR (OPERATORS); *intro:* VCAL.CURVILINEAR (TRANSFORM, SCALE-FACTORS) |
| MA221TA.U2 | Vector integration | VCAL.INT |
| MA221TA.U3 | Laplace transforms | LAP.BASIC; LAP.PROP; LAP.SPECIAL |
| MA221TA.U4 | Inverse Laplace transforms | LAP.INVERSE |
| MA221TA.U5 | Roots of equations and numerical solution of ODEs | NM.ROOT (REGULA-FALSI, SECANT, NEWTON-RAPHSON); NM.ODE (TAYLOR, RUNGE-KUTTA, ADAMS-BASHFORTH); *intro:* NM.ROOT (BISECTION) |
| MA221TB.U1 | Vector differentiation | VCAL.CURVE; VCAL.GRAD; VCAL.DIVCURL |
| MA221TB.U2 | Vector integration | as MA221TA.U2 |
| MA221TB.U3 | Partial differential equations | PDE.FORM (CONSTANTS, FUNCTIONS, LAGRANGE); PDE.SEP (METHOD, CLASSICAL) |
| MA221TB.U4 | Roots of equations and numerical solution of ODEs | as MA221TA.U5 |
| MA221TB.U5 | Interpolation, numerical differentiation and quadrature | as MA211TA.U5 |
| MA221TC.U1 | Number theory | NT.DIV; NUM.FACT (FTA); NT.CONG |
| MA221TC.U2 | Vector differentiation | as MA221TB.U1 |
| MA221TC.U3 | Vector integration | as MA221TA.U2 |
| MA221TC.U4 | Higher-order linear differential equations | as MA211TB.U5 |
| MA221TC.U5 | Interpolation, numerical differentiation and quadrature | as MA211TA.U5 |
| MA221TD.U1 | Vector differentiation | as MA221TB.U1 |
| MA221TD.U2 | Vector integration | as MA221TA.U2 |
| MA221TD.U3 | Laplace and inverse Laplace transforms | LAP.BASIC; LAP.PROP; LAP.INVERSE |
| MA221TD.U4 | Roots, series and numerical solution of ODEs | NM.ROOT (REGULA-FALSI, SECANT, NEWTON-RAPHSON); NM.ODE (TAYLOR, RUNGE-KUTTA, ADAMS-BASHFORTH); SER.EXPAND; *intro:* NM.ROOT (BISECTION) |
| MA221TD.U5 | Interpolation, numerical differentiation and quadrature | as MA211TA.U5 |
| MAT149AT.U1 | Partial and vector differentiation (provisional, 2022-scheme bridge course) | PD.DERIV (FIRST, TOTAL, CHAIN); PD.APPLY (JACOBIAN); VCAL.CURVE (MOTION); VCAL.GRAD (GRADIENT); VCAL.DIVCURL (DIVERGENCE, CURL, LAPLACIAN); *intro:* VCAL.CURVE (DERIVATIVE) |
| MAT149AT.U2 | Higher-order linear differential equations (provisional, 2022-scheme bridge course) | ODE.CONST (CF-REAL, CF-COMPLEX, PI-EXPONENTIAL, PI-TRIG, PI-POLYNOMIAL) |
| MAT149AT.U3 | Numerical methods (provisional, 2022-scheme bridge course) | NM.ROOT (NEWTON-RAPHSON); NM.ODE (TAYLOR, RUNGE-KUTTA); NM.QUAD (SIMPSON-THIRD, SIMPSON-EIGHTH, WEDDLE); *intro:* NM.ROOT (BISECTION) |

## Origin courses: what the diploma taught

Generated from `src/mappings/DTE-C20.yaml` and `src/mappings/DTE-C25.yaml`.

#### DTE-C20

| Unit | Title | Skills (core unless marked) |
|---|---|---|
| 20SC01T.U1 | Matrices and determinants | MAT.BASIC (TYPES, ADD-SCALE, MULTIPLY); MAT.DET (ORDER-2, ORDER-3, COFACTORS); MAT.INV (CRAMER, ADJOINT, INVERSE); LA.EIGEN (CHARACTERISTIC); *intro:* MAT.BASIC (TRANSPOSE); LA.EIGEN (VALUES-VECTORS) |
| 20SC01T.U2 | Straight lines | CG.LINE (SLOPE, INTERCEPTS, EQUATION, GENERAL-FORM, ANGLE, PARALLEL-PERPENDICULAR) |
| 20SC01T.U3 | Trigonometry | TRIG.CIRCLE (RADIAN, SIGNS, ALLIED); TRIG.ID (COMPOUND, DOUBLE, TRIPLE, SUM-PRODUCT); *intro:* TRIG.CIRCLE (UNIT); TRIG.RATIO (STANDARD-ANGLES); TRIG.ID (PYTHAGOREAN) |
| 20SC01T.U4 | Differential calculus and its applications | DIF.IDEA (STANDARD, EXP-LOG); DIF.FORM (INVERSE-TRIG); DIF.RULE; DIF.APPLY (TANGENT-NORMAL, MOTION, EXTREMA); *intro:* DIF.IDEA (MEANING) |
| 20SC01T.U5 | Integral calculus and its applications | INT.INDEF (ANTIDERIVATIVE, STANDARD, REWRITE); INT.METHOD (SUBSTITUTION, PARTS); INT.DEF (EVALUATE); INT.AREA (UNDER-CURVE, REVOLUTION); *intro:* INT.INDEF (TRIG-IDENTITIES); INT.FORMS (QUADRATIC); INT.DEF (SUBSTITUTION); INT.AREA (BETWEEN-CURVES) |
| 20SC01T-2024.U1 | Matrices and determinants, 2 × 2 only (2024-25 revision) | MAT.BASIC (ADD-SCALE, TRANSPOSE, MULTIPLY); MAT.DET (ORDER-2, COFACTORS); MAT.INV (CRAMER, ADJOINT, INVERSE); *intro:* MAT.BASIC (TYPES); LA.EIGEN (CHARACTERISTIC) |
| 20SC01T-2024.U2 | Straight lines (2024-25 revision) | CG.LINE (SLOPE, INTERCEPTS, EQUATION, GENERAL-FORM, PARALLEL-PERPENDICULAR) |
| 20SC01T-2024.U3 | Trigonometry (2024-25 revision) | TRIG.CIRCLE (RADIAN, SIGNS, ALLIED); TRIG.RATIO (STANDARD-ANGLES); TRIG.ID (COMPOUND); *intro:* TRIG.CIRCLE (UNIT); TRIG.ID (PYTHAGOREAN, DOUBLE, TRIPLE) |
| 20SC01T-2024.U4 | Differentiation and its applications (2024-25 revision) | DIF.IDEA (STANDARD, EXP-LOG); DIF.RULE (LINEARITY, PRODUCT, QUOTIENT, SECOND); DIF.APPLY (TANGENT-NORMAL, MOTION); *intro:* DIF.IDEA (MEANING) |
| 20SC01T-2024.U5 | Integration and its applications, algebraic integrands (2024-25 revision) | INT.INDEF (ANTIDERIVATIVE, STANDARD, REWRITE); INT.METHOD (PARTS); INT.DEF (EVALUATE); INT.AREA (UNDER-CURVE, REVOLUTION) |
| 20SC02P.U2 | Summarising data | DATA.REP |
| 20SC02P.U3 | Measures of location and dispersion | DATA.CENT (RAW); DATA.DISP; *intro:* DATA.CENT (GROUPED-MEAN); DATA.MOMENT (SKEW-KURTOSIS) |
| DCET-2023.EM1 | Matrices and determinants (DCET) | MAT.BASIC (TYPES, ADD-SCALE, MULTIPLY); MAT.DET (ORDER-2, ORDER-3, COFACTORS); MAT.INV (CRAMER, ADJOINT, INVERSE); LA.EIGEN (CHARACTERISTIC) |
| DCET-2023.EM2 | Straight lines (DCET) | as 20SC01T.U2 |
| DCET-2023.EM3 | Trigonometry (DCET) | TRIG.CIRCLE (RADIAN, SIGNS, ALLIED); TRIG.ID (COMPOUND, DOUBLE, TRIPLE, SUM-PRODUCT) |
| DCET-2023.EM4 | Differential calculus and its applications (DCET) | DIF.IDEA (STANDARD, EXP-LOG); DIF.FORM (INVERSE-TRIG); DIF.RULE; DIF.APPLY (TANGENT-NORMAL, MOTION, EXTREMA) |
| DCET-2023.EM5 | Integral calculus and its applications (DCET) | INT.INDEF (ANTIDERIVATIVE, STANDARD, REWRITE); INT.METHOD (SUBSTITUTION, PARTS); INT.DEF (EVALUATE); INT.AREA (UNDER-CURVE, REVOLUTION) |
| DCET-2023.SA2 | Summarising data (DCET) | as 20SC02P.U2 |
| DCET-2023.SA3 | Measures of location and dispersion (DCET) | DATA.CENT (RAW); DATA.DISP; *intro:* DATA.MOMENT (SKEW-KURTOSIS) |

**What the 2024-25 revision of 20SC01T dropped** (the original's core or intro skills that the revision lacks or holds only at intro): MAT.DET.ORDER-3; LA.EIGEN.VALUES-VECTORS; LA.EIGEN.CHARACTERISTIC (core → intro); CG.LINE.ANGLE; TRIG.ID.SUM-PRODUCT; TRIG.ID.DOUBLE and TRIPLE (core → intro); DIF.FORM.INVERSE-TRIG; DIF.RULE.CHAIN; DIF.APPLY.EXTREMA (and normals); INT.METHOD.SUBSTITUTION; INT.INDEF.TRIG-IDENTITIES; INT.FORMS.QUADRATIC; INT.DEF.SUBSTITUTION; INT.AREA.BETWEEN-CURVES; MAT.BASIC.TYPES is no longer examined. It raises only MAT.BASIC.TRANSPOSE and TRIG.RATIO.STANDARD-ANGLES to core. While both versions share DTE-C20, the original decides the priors; the revision needs a framework id of its own to count.

#### DTE-C25

| Unit | Title | Skills (core unless marked) |
|---|---|---|
| 25SC11I.U1 | Matrices and determinants, 2 × 2 | MAT.BASIC; MAT.DET (ORDER-2, COFACTORS); MAT.INV (CRAMER, ADJOINT, INVERSE); *intro:* LA.EIGEN (CHARACTERISTIC, VALUES-VECTORS) |
| 25SC11I.U2 | Vectors | VEC.ALGEBRA (DEFINE, COMPONENTS, UNIT-VECTOR, ADD-SCALE); VEC.PRODUCT (DOT, PROJECTION, WORK) |
| 25SC11I.U3 | Trigonometry | TRIG.RATIO (STANDARD-ANGLES, HEIGHTS); TRIG.ID (COMPOUND, DOUBLE, TRIPLE); TRIG.CIRCLE (RADIAN, SIGNS, ALLIED); *intro:* TRIG.RATIO (DEFINE); TRIG.ID (PYTHAGOREAN); TRIG.CIRCLE (UNIT, GRAPHS) |
| 25SC11I.U4 | Complex numbers | CPX.ALGEBRA (DEFINE, ARITHMETIC, DIVIDE); CPX.FORM (MODULUS-ARGUMENT, POLAR, EXPONENTIAL); *intro:* CPX.FORM (ARGAND) |
| 25SC11I.U5 | Limits | LIM.IDEA (INTUITIVE); LIM.EVAL (FACTORISE, RATIONALISE, INFINITY, POWER-RULE, TRIG); *intro:* FUN.REL (FUNCTION); LIM.IDEA (LAWS); LIM.EVAL (EXP-LOG); FUN.GRAPH (EVEN-ODD, STANDARD); FUN.EXPLOG (EXPONENTIAL) |
| 25SC11I.P | Frequency tables and charts in a spreadsheet | *intro:* DATA.REP (FREQUENCY, GRAPHS) |
| 25SC21I.U1 | Straight lines | CG.LINE (SLOPE, INTERCEPTS, EQUATION, GENERAL-FORM, PARALLEL-PERPENDICULAR); *intro:* DATA.FIT (LINE) |
| 25SC21I.U2 | Differentiation | DIF.IDEA; DIF.RULE |
| 25SC21I.U3 | Applications of derivatives | DIF.APPLY (TANGENT-NORMAL, MOTION) |
| 25SC21I.U4 | Integration | INT.INDEF (ANTIDERIVATIVE, STANDARD, REWRITE); INT.METHOD (SUBSTITUTION, PARTS); *intro:* INT.INDEF (TRIG-IDENTITIES) |
| 25SC21I.U5 | Definite integrals and their applications | INT.DEF (EVALUATE, SUBSTITUTION); INT.AREA (UNDER-CURVE, REVOLUTION) |

## Skills no diploma or BE unit covers

140 skills appear in none of the four post-school files. That is right for almost all of them: they are the class 5–12 skills that VTU and RVCE assume and that neither diploma names, so on a lateral route they are ancestors at the neutral 0.50 prior (or, when a route starts from class 10, at 0.75 for the class 8–10 ones the school framework covers).

| File | Not covered | What they are |
|---|---|---|
| foundations | 47 | Classes 5–10 number, early algebra, geometry and mensuration; DATA.CENT.GROUPED-MEDIAN-MODE; PROB.BASIC.EMPIRICAL and COUNTING |
| algebra | 47 | Polynomials, linear systems, quadratics, inequalities, partial fractions, sequences, sets, relations and functions, exponentials and logarithms, counting and the binomial theorem, MAT.DET.PROPERTIES, MAT.INV.SOLVE |
| geometry | 21 | Cartesian plane, CG.LINE.POINT-DISTANCE, conics and regions, 3D points, lines and surfaces, VEC.ALGEBRA.SECTION, VEC.PRODUCT.CROSS |
| calculus | 15 | Continuity, implicit/logarithmic/parametric differentiation, related rates, monotonicity, optimisation, repeated parts, partial fractions, the quadratic and root integral forms, properties of definite integrals, INT.DEF.IMPROPER, PD.DERIV.IMPLICIT |
| trigonometry | 7 | TRIG.RATIO.FROM-ONE, TRIG.ID.HYPERBOLIC, trigonometric equations and inverse functions, CPX.ALGEBRA.QUADRATIC, CPX.FORM.MULTIPLY-POLAR |
| engineering | 3 | ODE.BASIC.FORM, SEPARABLE, HOMOGENEOUS (class 12 ODEs; VTU starts at Bernoulli and exact equations) |

Worth a reviewer's look:

- **No mapping of any framework covers 13 skills** (as of this writing; the school mappings may still add some): NUM.INT.ABSOLUTE, NUM.FRAC.COMPOUND, EALG.EXPR.POWERS, EALG.LINEQ.REARRANGE, PROB.BASIC.COUNTING, ALG.LINSYS.THREE-VARIABLES, MAT.DET.PROPERTIES, INT.DEF.IMPROPER, PD.DERIV.IMPLICIT, ODE.BASIC.FORM, S3.SPACE.SURFACES, TRIG.ID.HYPERBOLIC, CPX.FORM.MULTIPLY-POLAR. All are inferred prerequisites (confidence 0.5–0.6); that is expected, and they keep the 0.50 prior.
- **PD.DERIV.IMPLICIT** has no dependent skill and no unit names it, so it lies outside every lateral route's scope. VTU's "total derivative" sections may teach it; on review, either give it a dependent skill and map it, or drop it.
- **ODE.BASIC.LINEAR** and **LA.SYS.HOMOGENEOUS** are covered by VTU only at intro (not examined; LA.SYS.HOMOGENEOUS is never named), so on a VTU route they are ancestors at 0.50 although a diploma student has met neither. RVCE covers LA.SYS.HOMOGENEOUS at core.
- **DIF.APPLY.RATES** (related rates) is no longer covered by any diploma unit after the calculus author split DIF.APPLY.MOTION out of it, which is right: the diplomas teach velocity and acceleration, not related rates.

## Reference: CBSE-2026-27 chapters (the gap layer)

The skeleton's original summary, kept for reference; the CBSE mapping itself is `src/mappings/CBSE-2026-27.yaml`, written by the school-mappings pass.

| Class · chapter | Clusters |
|---|---|
| XI Sets; relations and functions | FUN.SET; FUN.REL (CARTESIAN, FUNCTION, DOMAIN-RANGE); FUN.GRAPH; FUN.OPS (ARITHMETIC, COMPOSE); FUN.EXPLOG (EXPONENTIAL, DEFINITION) |
| XI Trigonometric functions | TRIG.CIRCLE; TRIG.ID (not HYPERBOLIC); TRIG.INV.EQUATIONS |
| XI Complex numbers; inequalities; P&C; binomial; sequences | CPX.ALGEBRA; CPX.FORM (ARGAND, MODULUS-ARGUMENT, POLAR); ALG.INEQ.LINEAR; CMB.COUNT; SEQ.PATTERN; SEQ.PROG |
| XI Straight lines; conics; 3D | CG.LINE; CG.CONIC (not REGIONS); S3.SPACE (not SURFACES) |
| XI Limits and derivatives | LIM.IDEA; LIM.EVAL (not INFINITY); DIF.IDEA; DIF.RULE (LINEARITY, PRODUCT, QUOTIENT, CHAIN) |
| XI Statistics; probability | DATA.DISP (MEAN-DEVIATION, VARIANCE); PROB.BASIC |
| XII Relations, functions, inverse trigonometry | FUN.REL.ONE-ONE-ONTO; TRIG.INV (PRINCIPAL, GRAPHS) |
| XII Matrices; determinants | MAT.BASIC; MAT.DET; MAT.INV (not CRAMER); CG.PLANE.TRIANGLE-AREA |
| XII Continuity, differentiability, applications | LIM.CONT; DIF.RULE; DIF.FORM; DIF.APPLY |
| XII Integrals and their applications | INT.INDEF; INT.METHOD; INT.FORMS; INT.DEF; INT.AREA.UNDER-CURVE; CG.CONIC.REGIONS |
| XII Differential equations | ODE.BASIC (ORDER-DEGREE, SEPARABLE, HOMOGENEOUS, LINEAR) |
| XII Vectors; 3D | VEC.ALGEBRA; VEC.PRODUCT (not WORK); S3.LINE |
| XII Probability | PROB.COND |
| IX–X (foundations) | NUM.REAL, NUM.FACT.FTA, EALG.EXPR, EALG.FACTOR, ALG.POLY, ALG.LINSYS, ALG.QUAD, SEQ.PATTERN.RULES, SEQ.PROG (AP, GP-TERM), CG.PLANE, GEOM.*, TRIG.RATIO, TRIG.ID.PYTHAGOREAN, MENS.*, DATA.CENT, PROB.BASIC (SAMPLE-SPACE, EMPIRICAL, CLASSICAL) |

## What could not be verified

1. **RVCE 2025-scheme bridge course** for lateral entrants: not public. MAT149AT (2022 scheme) stands in, marked provisional in RVCE-2025.yaml. RVCE's site and the Internet Archive both refused automated requests on 2026-11-13, so the RVCE mapping follows the page-referenced summary in RVCE-2025.md (read from the 2025-08-24 snapshot) and could not be re-read. Ask faculty (list in RVCE-2025.md).
2. **Which C-20 version current lateral entrants took** (original 2020-21 or the 2024-25 revision); depends on diploma start year. DTE-C20's priors follow the original. Ask a polytechnic or DTE; give the revision its own framework id when it matters (about the 2027-28 BE intake).
3. **NCERT class 8 (*Ganita Prakash*) chapter list**: NCERT's site did not respond; the class 5–8 foundations are built from third-party chapter lists and from what classes 9–12 assume.
4. ~~VTU 1BMATDIP310 module 1 indeterminate forms~~: resolved from the printed page: ∞/∞, ∞ − ∞, 0⁰ and 1^∞. The module is titled "Polar Curves and Curvature" but lists no curvature topic, so no curvature skill is mapped to it.
5. **VTU code slips**: Additional Mathematics syllabi also say 1BMATDIP301/401 in one paragraph; three blow-ups carry a wrong course title header; the textbook lines of 1BMATS101 module 2 (garbled) and 1BMATC201 module 5 (repeats module 4) are not cited. Content was taken from the module text.
6. **C-25 code slip**: 25SC21I's scheme table prints 24SC21I.
7. **DCET for C-25 students** (from about 2028) is not published; the 2023 DCET syllabus follows the original C-20 maths, and DTE-C20.yaml maps it as DCET-2023.
8. **C-20 semester**: both 20SC01T and 20SC02P are "semester I/II" depending on branch; the mapping records semester 1 for both.
9. **Hyperbolic functions** (TRIG.ID.HYPERBOLIC, confidence 0.5) and **standard surfaces** (S3.SPACE.SURFACES, 0.5): still named by no unit of any framework mapped so far. Keep or drop on review.
10. Lateral entrants also take their stream's semester-3 maths directly (e.g. VTU 1BMATCS301); those courses are outside v1.
