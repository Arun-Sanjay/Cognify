# Coverage: goal and origin units → skill clusters (graph v1, lateral-entry route)

Written 2026-11-13 with the skeleton in `graph/src/skills/*.yaml`. It is the starting point for the mapping step (`graph/src/mappings/<framework>.yaml`): each row names the clusters whose skills a unit covers. Where a unit covers only part of a cluster, the skills are named. Depth (intro / core / extended) and order are left to the mapping step; the notes at the end collect the depth hints the syllabi give.

## The skeleton at a glance

| File | Skills | Clusters | What it holds |
|---|---|---|---|
| foundations | 72 | 22 | Classes 5–10 number, early algebra, basic geometry, mensuration; the data → statistics strand to BE (RVCE) and probability to Bayes (VTU Additional Maths II) |
| algebra | 69 | 18 | Polynomials, equations, inequalities, partial fractions, sequences, sets/relations/functions, exponentials and logs, counting and binomial, school/diploma matrices and determinants, BE number theory (RVCE CS stream) |
| trigonometry | 51 | 13 | Trigonometry, inverse and hyperbolic functions, complex numbers, polar coordinates and curves, curvature, Laplace transforms |
| geometry | 63 | 14 | Cartesian plane, lines, conics, 3D, vectors, multiple integrals, vector calculus, curvilinear coordinates |
| calculus | 67 | 19 | Limits, continuity, differentiation, integration, series and L'Hôpital, reduction formulae, Beta/Gamma, partial differentiation, PDEs |
| engineering | 72 | 18 | BE linear algebra (rank onwards, vector spaces, transformations, numerical linear algebra), ODEs (class 12 to BE), numerical methods |
| **Total** | **394** | **104** | 30 strands; 59 gateway skills; 5 diploma-only skills; 6 `foundation-root` starting points (NUM.INT.OPS, NUM.FRAC.EQUIVALENT, NUM.FACT.PRIME, GEOM.ANGLE.PAIRS, MENS.AREA.POLYGONS, DATA.REP.FREQUENCY), which have no prerequisites by design until the classes 5–8 catch-up layer |

`graph:check` on the skeleton (2026-11-13): 0 errors; the warnings are the expected stub ones (no items yet, no edges yet, gateway skills still stubs).

**Why the split differs from the suggested one.** The BE layer alone is about 155 skills across eight VTU and eight RVCE course variants, far more than one author file of 50–75. So each BE topic went to the author whose school material it grows out of: vector calculus and multiple integrals to geometry (with vectors and regions), single-variable BE calculus and partial differentiation to calculus, statistics and probability to foundations (where the data strand starts in class 7), number theory to algebra, and polar curves, curvature and Laplace transforms to trigonometry (otherwise the smallest file, and both lean on its trigonometric, periodic and complex-exponential material). School matrices and determinants sit in algebra, as CBSE files them; engineering keeps linear algebra from rank onwards, ODEs and numerical methods. A file is only an author group: the Map screen groups by strand and grade, and `requires` may point at any file.

**Strands** (declared once each): foundations NUM, EALG, GEOM, MENS, DATA, PROB · algebra ALG, SEQ, FUN, CMB, MAT, NT · trigonometry TRIG, CPX, POL, LAP · geometry CG, S3, VEC, MI, VCAL · calculus LIM, DIF, INT, SER, PD, PDE · engineering LA, ODE, NM.

## Goal courses: VTU-2025

| Course · module | Clusters (skills where partial) |
|---|---|
| **1BMATS101** M1 Calculus | PD.DERIV; PD.APPLY (JACOBIAN, TAYLOR-2VAR, EXTREMA) |
| M2 Vector calculus | VCAL.GRAD; VCAL.DIVCURL (not LAPLACIAN); POL.COORD (CONVERT; intro only); VCAL.CURVILINEAR (TRANSFORM, SCALE-FACTORS) |
| M3 Systems, eigenvalues | LA.ROW; LA.SYS (CONSISTENCY, NETWORK-FLOW); LA.SOLVE (GAUSS, GAUSS-JORDAN; GAUSS-SEIDEL in the lab list); LA.EIGEN |
| M4 Vector spaces | LA.SPACE |
| M5 Linear transformations | LA.MAP |
| **1BMATE101** M1 Differential calculus | POL.COORD; POL.TANGENT; POL.CURVATURE (CARTESIAN, PARAMETRIC, POLAR, PEDAL) |
| M2 Series, indeterminate forms, partials | SER.EXPAND; SER.INDET; PD.DERIV; PD.APPLY (JACOBIAN, EXTREMA) |
| M3 First-order and non-linear ODEs | ODE.BASIC (LINEAR, BERNOULLI); ODE.EXACT (TEST-SOLVE, INTEGRATING-FACTOR, ORTHOGONAL, MODELS: L-R, C-R); ODE.NONLINEAR |
| M4 Higher-order ODEs | ODE.CONST (not INITIAL-VALUES); ODE.VARIABLE (PARAMETERS, CAUCHY, LEGENDRE, OSCILLATIONS: L-C-R) |
| M5 Linear algebra | LA.ROW; LA.SYS (CONSISTENCY, NETWORK-FLOW); LA.SOLVE (GAUSS, GAUSS-SEIDEL); LA.EIGEN (CHARACTERISTIC, VALUES-VECTORS); LA.NUMERIC.POWER-METHOD |
| **1BMATM101** M1 | as 1BMATE101 M1 |
| M2 | as 1BMATE101 M2 |
| M3 First-order ODEs | ODE.BASIC (LINEAR, BERNOULLI); ODE.EXACT (TEST-SOLVE, INTEGRATING-FACTOR, ORTHOGONAL, MODELS: growth and decay) |
| M4 Linear algebra 1 | LA.ROW; LA.SYS (CONSISTENCY, NETWORK-FLOW); LA.SOLVE (all four; GAUSS-JORDAN for the inverse) |
| M5 Linear algebra 2 | LA.EIGEN; LA.NUMERIC.POWER-METHOD; LA.ADVANCED |
| **1BMATC101** M1, M2 | as 1BMATE101 M1, M2 |
| M3 First-order ODEs | as 1BMATM101 M3 |
| M4 Higher-order ODEs | ODE.CONST (not INITIAL-VALUES); ODE.VARIABLE (OSCILLATIONS: mass–spring) |
| M5 Linear algebra | as 1BMATE101 M5 |
| **1BMATS201** M1 Errors, roots | NM.ROOT |
| M2 Numerical linear systems | LA.NUMERIC; LA.SOLVE (LU, GAUSS-SEIDEL) |
| M3 Interpolation | NM.DIFF (TABLES, NEWTON-FORWARD, NEWTON-BACKWARD); NM.INTERP |
| M4 First- and higher-order ODEs | ODE.BASIC (LINEAR, BERNOULLI); ODE.EXACT (TEST-SOLVE, INTEGRATING-FACTOR); ODE.CONST (CF-REAL, CF-COMPLEX, PI-*) |
| M5 Quadrature, numerical ODEs | NM.QUAD; NM.ODE (TAYLOR, MODIFIED-EULER, RUNGE-KUTTA, MILNE) |
| **1BMATE201** M1 Integral calculus | MI.ITERATED (DOUBLE, TRIPLE, CHANGE-ORDER, POLAR; LIMITS taught but not examined); MI.APPLY (AREA, VOLUME); INT.SPECIAL (GAMMA, BETA) |
| M2 Vector calculus | VCAL.GRAD; VCAL.DIVCURL (not LAPLACIAN); VCAL.INT (LINE, GREEN, STOKES) |
| M3 Numerical methods 1 | NM.ROOT (REGULA-FALSI, NEWTON-RAPHSON); NM.DIFF (TABLES, NEWTON-FORWARD, NEWTON-BACKWARD); NM.INTERP (DIVIDED, LAGRANGE); NM.QUAD (TRAPEZOIDAL, SIMPSON-THIRD, SIMPSON-EIGHTH) |
| M4 Numerical methods 2 | NM.ODE |
| M5 Laplace transforms | LAP.BASIC; LAP.PROP; LAP.SPECIAL (UNIT-STEP, PERIODIC); LAP.INVERSE |
| **1BMATM201** M1 | as 1BMATE201 M1 |
| M2 Higher-order ODEs | ODE.CONST (not INITIAL-VALUES); ODE.VARIABLE (PARAMETERS, CAUCHY, LEGENDRE, OSCILLATIONS: mass–spring) |
| M3 Vector calculus | VCAL.GRAD; VCAL.DIVCURL (not LAPLACIAN); VCAL.INT (LINE incl. work done, SURFACE as flux, GREEN, STOKES) |
| M4, M5 | as 1BMATE201 M3, M4 |
| **1BMATC201** M1 | as 1BMATE201 M1 |
| M2 PDEs | PDE.FORM (CONSTANTS, FUNCTIONS, DIRECT); PDE.SEP (METHOD, DERIVE) |
| M3, M4, M5 | as 1BMATM201 M3, M4, M5 |
| **1BMATDIP310** M1 Polar curves | POL.COORD; POL.TANGENT; SER.INDET |
| M2 Partial differentiation | PD.DERIV (FIRST, TOTAL, CHAIN); PD.APPLY.JACOBIAN; SER.EXPAND |
| M3 Integral calculus | INT.SPECIAL.REDUCTION; MI.ITERATED (DOUBLE, TRIPLE); MI.APPLY.AREA |
| M4 Vector calculus | VCAL.CURVE; VCAL.GRAD (FIELDS, GRADIENT); VCAL.DIVCURL (DIVERGENCE, CURL) |
| M5 Linear algebra | LA.ROW; LA.SYS.CONSISTENCY; LA.SOLVE (GAUSS, GAUSS-SEIDEL); LA.EIGEN (CHARACTERISTIC, VALUES-VECTORS, 2×2) |
| **1BMATDIP410** M1 Higher-order ODEs | ODE.CONST |
| M2 Non-linear ODEs | ODE.NONLINEAR |
| M3 Numerical methods 1 | NM.DIFF (TABLES, NEWTON-FORWARD, NEWTON-BACKWARD); NM.INTERP (DIVIDED, LAGRANGE); NM.QUAD (TRAPEZOIDAL, SIMPSON-THIRD, SIMPSON-EIGHTH) |
| M4 Numerical methods 2 | NM.ROOT (REGULA-FALSI, NEWTON-RAPHSON); NM.ODE (TAYLOR, MODIFIED-EULER, RUNGE-KUTTA) |
| M5 Probability | PROB.BASIC (SAMPLE-SPACE, EVENTS, ADDITION); PROB.COND |

## Goal courses: RVCE-2025 (provisional)

| Course · unit | Clusters (skills where partial) |
|---|---|
| **MA211TA/TB/TC/TD** I Linear algebra | LA.ROW; LA.SYS (CONSISTENCY, HOMOGENEOUS); LA.SOLVE (GAUSS, GAUSS-JORDAN, GAUSS-SEIDEL); LA.EIGEN (CHARACTERISTIC, VALUES-VECTORS, PROPERTIES); LA.NUMERIC.POWER-METHOD |
| **MA211TA/TB/TC** II Differential calculus | POL.COORD; POL.TANGENT.ANGLE; POL.CURVATURE (CARTESIAN, PARAMETRIC, POLAR, CENTRE); SER.EXPAND |
| **MA211TA/TB/TC** III, **TD** II Partial differentiation | PD.DERIV; PD.APPLY (JACOBIAN, EXTREMA, LAGRANGE) |
| **MA211TA/TB/TC** IV, **TD** III Multiple integrals | MI.ITERATED; MI.APPLY |
| **MA211TA** V Numerical methods | NM.DIFF; NM.INTERP.LAGRANGE; NM.QUAD (SIMPSON-THIRD, SIMPSON-EIGHTH, WEDDLE) |
| **MA211TB** V, **TD** IV Higher-order ODEs | ODE.CONST (not INITIAL-VALUES); ODE.VARIABLE (PARAMETERS, CAUCHY, OSCILLATIONS) |
| **MA211TC** V, **TD** V Statistics | DATA.MOMENT; DATA.FIT; DATA.CORR (with DATA.DISP.VARIANCE underneath) |
| **MA221TA** I Vector differentiation | VCAL.GRAD (FIELDS covers its vector-valued functions); VCAL.DIVCURL; VCAL.CURVILINEAR |
| **MA221TA/TB/TD** II, **TC** III Vector integration | VCAL.INT |
| **MA221TA** III Laplace transform | LAP.BASIC; LAP.PROP; LAP.SPECIAL |
| **MA221TA** IV Inverse Laplace transform | LAP.INVERSE |
| **MA221TA** V, **TB** IV, **TD** IV Numerical methods I | NM.ROOT (BISECTION as the intermediate value property, REGULA-FALSI, SECANT, NEWTON-RAPHSON); NM.ODE (TAYLOR, RUNGE-KUTTA, ADAMS-BASHFORTH); TD IV adds SER.EXPAND |
| **MA221TB/TD** I, **TC** II Vector differentiation | VCAL.CURVE; VCAL.GRAD; VCAL.DIVCURL |
| **MA221TB** III PDEs | PDE.FORM (CONSTANTS, FUNCTIONS, LAGRANGE); PDE.SEP (METHOD, CLASSICAL) |
| **MA221TB/TC/TD** V Numerical methods II | NM.DIFF; NM.INTERP.LAGRANGE; NM.QUAD (SIMPSON-THIRD, SIMPSON-EIGHTH, WEDDLE) |
| **MA221TC** I Number theory | NT.DIV; NT.CONG (with NUM.FACT.FTA underneath) |
| **MA221TC** IV Higher-order ODEs | as MA211TB V |
| **MA221TD** III Laplace and inverse | LAP.BASIC; LAP.PROP; LAP.INVERSE (no step, impulse or periodic functions) |
| **MAT149AT** (2022-scheme bridge, stand-in) I | PD.DERIV (FIRST, TOTAL, CHAIN); PD.APPLY.JACOBIAN; VCAL.CURVE.MOTION; VCAL.GRAD.GRADIENT; VCAL.DIVCURL (DIVERGENCE, CURL, LAPLACIAN) |
| II | ODE.CONST (CF-REAL, CF-COMPLEX, PI-*) |
| III | NM.ROOT (BISECTION as the IVP, NEWTON-RAPHSON); NM.ODE (TAYLOR, RUNGE-KUTTA); NM.QUAD (SIMPSON-THIRD, SIMPSON-EIGHTH, WEDDLE) |

## Origin courses (what the diploma taught)

| Course · unit | Clusters (skills where partial) |
|---|---|
| **20SC01T** (C-20) 1 Matrices and determinants | MAT.BASIC; MAT.DET (ORDER-3 original only); MAT.INV (incl. CRAMER); LA.EIGEN.CHARACTERISTIC (2×2, intro); LA.EIGEN.VALUES-VECTORS (eigenvalues of 2×2, original only, intro) |
| 2 Straight lines | CG.LINE (not POINT-DISTANCE; ANGLE original only) |
| 3 Trigonometry | TRIG.RATIO.STANDARD-ANGLES; TRIG.CIRCLE (RADIAN, SIGNS, ALLIED); TRIG.ID (COMPOUND, DOUBLE, TRIPLE; SUM-PRODUCT original only) |
| 4 Differential calculus | DIF.IDEA (STANDARD, MEANING); DIF.RULE (LINEARITY, PRODUCT, QUOTIENT, SECOND; CHAIN original only); DIF.FORM.INVERSE-TRIG (original only); DIF.APPLY (TANGENT-NORMAL, RATES; EXTREMA original only) |
| 5 Integral calculus | INT.INDEF (ANTIDERIVATIVE, STANDARD, REWRITE); INT.METHOD.PARTS (SUBSTITUTION original only); INT.DEF.EVALUATE; INT.AREA (UNDER-CURVE, REVOLUTION) |
| **20SC02P** (C-20) 2 Summarising data | DATA.REP |
| 3 Location and spread | DATA.CENT.RAW; DATA.DISP; DATA.MOMENT.SKEW-KURTOSIS (graphs only, intro) |
| **25SC11I** (C-25) Matrices, determinants | MAT.BASIC (2×2); MAT.DET (ORDER-2, COFACTORS); MAT.INV (2×2, incl. CRAMER); LA.EIGEN.CHARACTERISTIC (2×2, intro) |
| Vectors | VEC.ALGEBRA; VEC.PRODUCT (DOT, PROJECTION, WORK) |
| Trigonometry | TRIG.RATIO (DEFINE, STANDARD-ANGLES, HEIGHTS); TRIG.ID (PYTHAGOREAN, COMPOUND, DOUBLE, TRIPLE); TRIG.CIRCLE (RADIAN, SIGNS, ALLIED; GRAPHS in practice) |
| Complex numbers | CPX.ALGEBRA (DEFINE, ARITHMETIC, DIVIDE); CPX.FORM (ARGAND, MODULUS-ARGUMENT, POLAR, EXPONENTIAL) |
| Limits | LIM.IDEA; LIM.EVAL (all six); FUN.REL.FUNCTION (intro) |
| Practice sessions | DATA.REP (FREQUENCY, GRAPHS); FUN.GRAPH.EVEN-ODD; FUN.EXPLOG.EXPONENTIAL (graphs only) |
| **25SC21I** (C-25) Straight lines | CG.LINE (SLOPE, INTERCEPTS, EQUATION, GENERAL-FORM, PARALLEL-PERPENDICULAR) |
| Differentiation | DIF.IDEA; DIF.RULE |
| Applications | DIF.APPLY (TANGENT-NORMAL, RATES) |
| Integration | INT.INDEF (ANTIDERIVATIVE, STANDARD, REWRITE); INT.METHOD (SUBSTITUTION, PARTS) |
| Definite integrals, applications | INT.DEF (EVALUATE, SUBSTITUTION); INT.AREA (UNDER-CURVE, REVOLUTION) |

## Reference: CBSE-2026-27 chapters (the gap layer)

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

Skills no CBSE, DTE or goal unit names on its own line (prerequisites we added, confidence 0.6 or 0.5): NUM.INT.ABSOLUTE, NUM.FRAC.COMPOUND, NUM.DEC.ROUND, EALG.EXPR.POWERS, EALG.LINEQ.REARRANGE, ALG.LINSYS.THREE-VARIABLES, ALG.QUAD.COMPLETE-SQUARE, ALG.INEQ.SIGN-CHART, FUN.GRAPH.PIECEWISE, FUN.OPS.INVERSE, FUN.EXPLOG (LAWS, NATURAL, EQUATIONS), CG.CONIC.REGIONS, S3.SPACE.SURFACES, MI.ITERATED.LIMITS, TRIG.ID.HYPERBOLIC, INT.INDEF.TRIG-IDENTITIES, INT.METHOD.PARTS-REPEATED, PD.DERIV.IMPLICIT, and the class 5–8 foundations.

## Notes for the mapping step (depth hints from the syllabi)

- VTU's blow-ups mark several items as taught but **not examined** in the SEE: Taylor series in two variables (only Maclaurin) in 1BMATS101; Taylor series in one variable in the 101 courses; linear (CV, ME: also exact) first-order ODEs in the 101 courses and linear ODEs in 1BMATS201, "already in PUC syllabus". That last remark is direct evidence that VTU assumes class-12 calculus, which is the gap this route exists for. Map these at `intro`, not `core`.
- 1BMATS101: polar coordinates and curves are introduction only (no problems); diagonalisation 2×2 only; vector spaces ℝⁿ only.
- 1BMATE201: no SEE questions on constructing limits from a region's description (MI.ITERATED.LIMITS stays a prerequisite but not examined); no Green/Stokes verification problems; no inverse Lagrange interpolation.
- 1BMATS201: modified Euler two steps, RK4 one step; no convergence or error analysis.
- Additional Mathematics II gives numerical formulae "without proof" and "only formulae"; examined online by MCQ (VTU CIE 100 marks), so map at `core` but expect recognition-level items.
- RVCE SEE has a 10-mark objective Part A over the whole syllabus; units I and II are compulsory.
- C-20 original vs revised: mark the skills that only the original taught (above) so the route prior can differ by diploma start year once that is confirmed.

## What could not be verified

1. **RVCE 2025-scheme bridge course** for lateral entrants: not public. MAT149AT (2022 scheme) stands in. RVCE's site refuses automated requests; its 2025 first-year book was read from the Internet Archive snapshot of 2025-08-24 and may have been revised since. Ask faculty (list in RVCE-2025.md).
2. **Which C-20 version current lateral entrants took** (original 2020-21 or the 2024-25 revision); depends on diploma start year. Ask a polytechnic or DTE.
3. **NCERT class 8 (*Ganita Prakash*) chapter list**: NCERT's site did not respond; the class 5–8 foundations are built from third-party chapter lists and from what classes 9–12 assume.
4. **VTU 1BMATDIP310 module 1**: the list of indeterminate forms lost its symbols in the PDF text; check the printed page.
5. **VTU code slips**: Additional Mathematics syllabi also say 1BMATDIP301/401 in one paragraph; three blow-ups carry a wrong course title header. Content was taken from the module text.
6. **C-25 code slip**: 25SC21I's scheme table prints 24SC21I.
7. **DCET for C-25 students** (from about 2028) is not published; the 2023 DCET syllabus follows the original C-20 maths.
8. **Hyperbolic functions** (TRIG.ID.HYPERBOLIC, confidence 0.5): no syllabus names them, but the elementary Laplace transforms of sinh and cosh assume them. Keep or drop on review.
9. **Standard surfaces** (S3.SPACE.SURFACES, 0.5): CBSE 2026-27 dropped planes, and no goal course names quadric surfaces, yet triple and surface integrals need them. Keep or drop on review.
10. Lateral entrants also take their stream's semester-3 maths directly (e.g. VTU 1BMATCS301); those courses are outside v1.
