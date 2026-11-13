# DTE-C20: Karnataka diploma, C-20 curriculum

What today's lateral entrants studied. Every Karnataka engineering diploma takes the same first-year mathematics. Topic lists below are our own summaries of the official documents, with page numbers. No text, questions or tables are copied.

| | |
|---|---|
| Issuing body | Department of Collegiate and Technical Education, Board of Technical Examinations, Bengaluru (Government of Karnataka). Hosted by the Department of Technical Education (DTE). |
| Scheme | C-20. First published for 2020-21. The maths course was revised "from 2024-2025" (the DTE page's own label). |
| Index page | https://dtek.karnataka.gov.in/52/c-20-syllabus/kn (retrieved 2026-11-13) |
| Courses | **20SC01T Engineering Mathematics**: semester I or II, 4 credits, 4 lecture hours a week, 52 hours, CIE 50 + SEE 50, common to all branches. **20SC02P Statistics and Analytics**: semester I or II, 4 credits, L:T:P 1:0:2 (6 hours a week, 78 hours), CIE 60 + SEE 40, common to all engineering branches. There is no other mathematics course in C-20 semesters 1–2 for the CS, EC, EE, ME or CV branches. |

## Documents read

1. **Revised 20SC01T** (in force from 2024-25), 18 pages: https://dtek.karnataka.gov.in/storage/pdf-files/CDC/RevisedC20EnggMaths.pdf. Hours and marks table p. 3; topic list pp. 4–5; session-by-session plan pp. 7–10; books p. 10.
2. **Original 20SC01T** (2020-21) and **20SC02P**, inside the branch's semester 1–2 book, e.g. CSE: https://dtek.karnataka.gov.in/storage/pdf-files/C-20%20syllabus/C_20_CSE_1_2_Sem.pdf (150 pages). 20SC01T is on pp. 15–24 (topic list pp. 16–17, session plan pp. 21–23); 20SC02P is on pp. 90–96. The ME book (C_20_DME_1_2_Sem.pdf) carries the same two courses.
3. **DCET syllabus, from 2023** (the lateral-entry entrance test, written against C-20), 14 pages: https://dtek.karnataka.gov.in/storage/pdf-files/CDC/DCETSyllabus-2023.pdf. Engineering Mathematics (20 marks) p. 3, Statistics and Analytics (20 marks) pp. 4–5. Its maths topics match the *original* 20SC01T.

## 20SC01T Engineering Mathematics

The revision removed a lot. Which version a student took depends on the year they started (see "Unverified" below).

| Unit (hours) | Original 2020-21 version (CSE book pp. 16–17, 21–23) | Revised from 2024-25 (pp. 4–5, 7–10) |
|---|---|---|
| 1 Matrices and determinants (10) | Matrix types; addition, subtraction, scalar and matrix multiplication; 2×2 and 3×3 determinants; singular matrices; Cramer's rule in 2 and 3 unknowns; adjoint and inverse of 2×2 and 3×3; characteristic equation and eigenvalues of a 2×2 matrix | Same topics, **2×2 only**: square-matrix algebra including transpose; 2×2 determinant and singular matrices; Cramer's rule in 2 unknowns; minors, cofactors, adjoint and inverse of a 2×2; characteristic equation of a 2×2 (eigenvalues no longer named) |
| 2 Straight lines (10 / 12) | Slope; intercepts; intercept, slope–intercept, slope–point, two-point and general forms; angle between two lines; parallel and perpendicular conditions; a line parallel or perpendicular to a given line | Same, but **no angle between two lines** and no slope–intercept form line item |
| 3 Trigonometry (10 / 8) | Radians and conversion; signs by quadrant (ASTC); allied angles (90°, 180°, 270°, 360° ± θ); compound angles (no proof); multiple angles; sum-to-product and product-to-sum (transformation) formulas | Same up to compound angles, with values at 15° and 75° and tan(45° + A); proofs of the 2A and 3A identities are shown but **not examined**; **transformation formulas removed** |
| 4 Differential calculus (11) | Standard derivatives including inverse trigonometric; sum, product and quotient rules; **chain rule**; second derivatives; slope of tangent and normal; velocity and acceleration; **local maxima and minima** | Standard derivatives (algebraic, trigonometric, exponential, logarithmic); sum, product (2 and 3 factors) and quotient rules; second derivatives; tangent at a point; velocity and acceleration. **No chain rule, normals or maxima/minima** |
| 5 Integral calculus (11) | Standard integrals including inverse trigonometric forms; rules; **substitution**; integration by parts; definite integrals; area enclosed by curves; volume of revolution | Integrals of constants, xⁿ, 1/xⁿ and eˣ only; rules; algebraic simplification first; parts for x eˣ, log x, x log x, x² log x; definite integrals of algebraic functions; area under y = f(x) and volume of revolution about the x-axis (algebraic f only). **No substitution, no trigonometric integrands** |

## 20SC02P Statistics and Analytics (CSE book pp. 90–96)

1. Data: kinds of data (qualitative, quantitative, discrete, continuous), collection tools (questionnaires, surveys, interviews, focus groups), data cleaning.
2. Summarising data, done in a spreadsheet: frequency and relative-frequency tables, grouped data; bar, pie and line graphs; frequency polygon and curve; relative-frequency polygon; histogram; box plot; stem-and-leaf plot.
3. Location and spread: range, mean, median, mode; quartile deviation, mean deviation, standard deviation, variance; skewness and kurtosis read from graphs.
4. Introduction to Python (syntax, types, variables, branches, loops, arrays, functions).

Units 1 (collection, cleaning) and 4 (Python) are not mathematics skills and are **not modelled** in the graph.

## What this means for the graph

- Most of C-20 maps onto school-level skills (class 10–12). Genuinely diploma-only: **Cramer's rule** (`MAT.INV.CRAMER`), **volume of a solid of revolution** (`INT.AREA.REVOLUTION`), **box and stem-and-leaf plots** (`DATA.REP.BOXPLOT`) and **quartile deviation** (`DATA.DISP.QUARTILE`).
- C-20 never teaches: functions and graphs, logarithms as a topic, sequences, binomial, P&C, probability, complex numbers, vectors, conics, 3D, limits as a topic, continuity, differential equations. These are the gap layer.
- Students on the revised version also never meet the chain rule, substitution, trigonometric integrals, 3×3 determinants or maxima/minima. That is a large extra gap for a BE first year that assumes them.

## Unverified

- **Which version current lateral entrants took.** The DTE page labels the revision "from 2024-2025". A student who started the diploma in 2023-24 (entering BE semester 3 in 2026-27) most likely took the original version in their first year. One who started in 2024-25 (BE in 2027-28) took the revised one. Confirm with a polytechnic or with DTE.
- The C-20 document gives no textbook chapter or page references for topics, only a reading list. `section_ref` for C-20 units can only point at these syllabus pages.
- The DCET syllabus for students of the C-25 scheme (who reach DCET around 2028) is not published.
