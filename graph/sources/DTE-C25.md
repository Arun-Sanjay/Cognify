# DTE-C25: Karnataka diploma, C-25 curriculum

The scheme in force for diploma students admitted from 2025-26. They reach BE semester 3 by lateral entry around 2028-29. Topic lists are our own summaries with page numbers. No text, questions or tables are copied.

| | |
|---|---|
| Issuing body | Department of Technical Education, Government of Karnataka |
| Scheme | C-25, "with effect from the AY 2025-26" (cover page of both documents) |
| Index page | https://dtek.karnataka.gov.in/49/c-25-revised-diploma---post-diploma-curricula-and-model-question-papers/kn (retrieved 2026-11-13) |
| Courses | **25SC11I Engineering Mathematics-I** (semester I) and **25SC21I Engineering Mathematics-II** (semester II). Both are integrated (theory + practice) courses for all engineering programmes: L:T:P 4:0:4, 8 hours a week, 104 hours, 6 credits, CIE 50 + SEE 50. The page lists no other mathematics or statistics course. |

## Documents read

1. **25SC11I**, 14 pages: https://dtek.karnataka.gov.in/storage/pdf-files/CDC/5_25SC11I_Engineering_Maths_I.pdf (byte-identical to the copy at vpp.klsbelagavi.org). Scheme table p. 2; course outcomes p. 4; week-by-week theory and practice pp. 4–7; references p. 7.
2. **25SC21I**, 15 pages: https://dtek.karnataka.gov.in/storage/pdf-files/CDC/6_25SC21I_Engineering_Maths_II.pdf. Course outcomes p. 4; week-by-week plan pp. 4–7; references p. 7.

## 25SC11I Engineering Mathematics-I (pp. 4–7)

| Weeks | Theory topics (our summary) | Practice sessions |
|---|---|---|
| 1–3 | **Matrices**: order and types; scalar multiple and transpose; addition, subtraction and product, **2×2 only**. **Determinants**: 2×2; Cramer's rule in 2 unknowns; minors, cofactors and adjoint (2×2); singular and non-singular; inverse (2×2); characteristic equation and its roots (2×2). | Matrix operations, determinant, inverse and Cramer's rule in a spreadsheet |
| 3–5 | **Vectors**: types (null, unit, equal, coplanar, collinear); position vector and magnitude; checking triangle types from vertices; unit vector; addition and subtraction; dot product, angle between vectors, orthogonality; projections; work done by a force. | GeoGebra: magnitudes, sums, dot product, work done |
| 6–8 | **Trigonometry**: recap of ratios and identities; radians; allied angles with the ASTC rule; compound angles (no proof) with values at 15°, 75°, 105°; sin 2A, cos 2A, tan 2A and sin 3A, cos 3A (with proof); heights and distances using the angle of elevation only. | Graphs of sin, cos, tan on [−π, π]; a home-made clinometer for heights |
| 9–10 | **Complex numbers**: real and imaginary parts; modulus and amplitude; conjugate; addition, subtraction, multiplication, division; polar and exponential forms and conversion from Cartesian form. | Plotting complex numbers; then frequency tables and bar, pie, line, scatter and histogram charts from random data |
| 11–13 | **Limits**: constants, variables and functions; the idea of a limit; limits by factorising and by rationalising; limits at infinity of a quotient; standard limits (xⁿ − aⁿ)/(x − a), sin θ/θ, tan θ/θ, (eˣ − 1)/x (no proof). | Graphs of odd, even, algebraic, trigonometric, exponential and logarithmic functions; sin x/x → 1 numerically |

## 25SC21I Engineering Mathematics-II (pp. 4–7)

| Weeks | Theory topics (our summary) |
|---|---|
| 1–2 | **Straight lines**: slope (m = tan θ) and intercepts; slope–intercept, slope–point, two-point and intercept forms (no proof); general form and reading slope and intercepts from it; parallel and perpendicular conditions; a line through a point parallel to a given line. |
| 3–6 | **Differentiation**: definition; derivative of a constant, xⁿ and e^(ax) from first principles; table of standard derivatives (algebraic, trigonometric, exponential, logarithmic); sum, difference and scalar-multiple rules; product rule (2 and 3 factors); quotient rule; chain rule for two functions; second derivatives. |
| 6–7 | **Applications**: slope and equation of the tangent and the normal; velocity and acceleration. |
| 8–11 | **Integration**: definition and table (algebraic, trigonometric, exponential); rules; algebraic and trigonometric integrands; substitution for f′(x)[f(x)]ⁿ and f′(x)/f(x); parts (ILATE) for x sin x, x cos x, x sec² x, x cosec² x, x eˣ, log x, x log x, x² log x. |
| 11–13 | **Definite integrals**: algebraic and trigonometric, and by substitution. **Applications**: area between a curve and the x-axis; volume of revolution about the x-axis. |

Practice sessions use graph paper, spreadsheets and GeoGebra's computer algebra system for the same topics (slopes, linear fits, derivative checks, tangents, integrals, solids of revolution).

## What this means for the graph

- C-25 adds **vectors, complex numbers and limits** that C-20 never had, and restores the chain rule and substitution. Its matrix work stays at 2×2.
- Diploma-only in C-25: **Cramer's rule** (`MAT.INV.CRAMER`), **work done as a dot product** (`VEC.PRODUCT.WORK`), **volume of revolution** (`INT.AREA.REVOLUTION`).
- Still never taught: functions as a topic, logarithms, sequences, binomial, P&C, probability, conics, 3D geometry, continuity, maxima and minima, inverse trigonometric functions, partial fractions, differential equations, 3×3 determinants.
- The practice sessions' spreadsheet and GeoGebra work is a tool skill, not modelled. The data charts in the semester-1 practice sessions map to `DATA.REP.*`.

## Unverified

- The scheme table on p. 2 of 25SC21I prints the code as "24SC21I"; the course page and the file name say 25SC21I. We use 25SC21I.
- The practice list in 25SC11I numbers some sessions twice (two "Practice-8"s, a "P" marker); harmless, noted only so mapping does not rely on practice numbers.
- No C-25 textbook is prescribed (references include NCERT XI–XII and Grewal), so `section_ref` can only cite these syllabus pages and week numbers.
