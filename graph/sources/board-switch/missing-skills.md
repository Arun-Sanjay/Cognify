# Skills the board-switch (v1.1) and catch-up (v1.2) routes need but the graph lacks

Written 2026-11-13 by the mapping step, after mapping the school frameworks (`src/mappings/CBSE-2026-27.yaml`, `CBSE-ADV-2026-27`, `CBSE-MID-2026-27`, `KSEAB-2026-27`, `KSEAB-PUC-2026-27`, `KA-STATE-2026-27`, `CISCE-ICSE-2026-27`, `CISCE-ISC-2026-27`). Every unit with `covers: []`, and every `# not mapped yet` comment in those files, points at a suggested id below. Each candidate was checked against the 404 skills in `src/skills/*.yaml` (names, descriptions and mastery checks), so nothing listed here exists under another name. Names and descriptions are our own words; units are cited by framework and unit id (see the mapping files for page references).

**Ids are suggestions.** The strand authors choose the final ids and grades. A new cluster is marked *new*.

**Priority.** **High**: examined on two or more boards, or a ★ row in `deltas.md` that a destination uses straight away. **Medium**: examined by one destination, or a ★ row of lesser need. **Low**: optional, not examined as a unit, or one board's extra.

## Already in the graph under another name (no new skill needed)

| Asked for in the research notes | Where it is | Note |
|---|---|---|
| Tree diagrams (CBSE IX probability) | `PROB.BASIC.SAMPLE-SPACE` lists outcomes with a tree; `PROB.COND.MULTIPLICATION` and `PROB.COND.TOTAL` multiply along branches (class 12) | CBSE IX only lists outcomes with trees, so SAMPLE-SPACE is enough |
| Recursive rules for sequences | `SEQ.PATTERN.RULES` (explicit or recursive rule) | |
| Quartiles and the interquartile range | `DATA.DISP.QUARTILE` (raw and grouped, IQR, quartile deviation) | It is tagged `diploma-only`, but ICSE X §6 teaches it: drop the tag |
| Median read from an ogive | `DATA.CENT.GROUPED-MEDIAN-MODE` (its description includes it) | Drawing the ogive is missing (`DATA.REP.OGIVE` below) |
| Base-10 logarithms: definition and laws | `FUN.EXPLOG.DEFINITION` and `FUN.EXPLOG.LAWS` work in any base; `DIF.IDEA.EXP-LOG` already checks a log to base 10 | Only the computational use (tables, characteristic and mantissa) is missing (`FUN.EXPLOG.COMMON`) |
| Slope and y-intercept of y = ax + b (CBSE IX) | `CG.LINE.SLOPE`, `ALG.LINSYS.GRAPH` (reads m and c) | The modelling side is missing (`ALG.LINSYS.LINEAR-MODEL`) |
| Density of the rationals; the square-root spiral | `NUM.REAL.RATIONAL` (rationals between two given ones); `NUM.REAL.SURDS` and `NUM.REAL.IRRATIONAL` | The density proof is folded into RATIONAL, so deltas.md's density ★ row gets 0.75, not 0.30 |
| Arc length and sector area | `MENS.AREA.SECTOR` (degrees), `TRIG.CIRCLE.RADIAN` (radians, s = rθ) | |
| Linear inequations with replacement sets (ICSE X) | `ALG.INEQ.LINEAR` with `FUN.SET.NOTATION` | A notation difference, not a skill |
| Matrices without determinants (ICSE X) | `MAT.BASIC.TYPES`, `ADD-SCALE`, `MULTIPLY` | |
| Sum and product of roots (ISC XI); zero–coefficient relations (CBSE X) | `ALG.POLY.ZEROS` | |
| Σn, Σn², Σn³ | `SEQ.PATTERN.SIGMA` | |
| Half and one-third angles (ISC XI) | `TRIG.ID.DOUBLE`, `TRIG.ID.TRIPLE` (read backwards) | |
| Focus–directrix definition of the conics (ISC XI) | `CG.CONIC.SECTIONS` | |
| Discount, profit and loss, percentage change | `NUM.RATIO.PERCENT` | Split only if items show a need |
| Heights and distances with tables (ICSE X) | `TRIG.RATIO.HEIGHTS` | Tables are a tool difference |
| Centroid from coordinates (ICSE X section formula) | `CG.PLANE.SECTION` (2-D), `VEC.ALGEBRA.SECTION`, `S3.SPACE.SECTION` | Add "the centroid ((x₁+x₂+x₃)/3, …)" to CG.PLANE.SECTION's description. The geometric fact (medians meet at 2:1) is missing: `GEOM.TRI.CENTROID` |

## Missing skills, by strand

Units are written `framework unit-id`, for example `CBSE-2026-27 IX.12`. "NCERT-2022" is the old-book framework; its mapping isn't written yet, so its units are cited by class and chapter.

### Number (NUM)

| Suggested id | Skill (our words) | Grade | Closest cluster | Needed by | Route | Priority |
|---|---|---|---|---|---|---|
| `NUM.WHOLE.PLACE-VALUE` | Read, write and compare whole numbers by place value, with expanded form | 5 | *new* NUM.WHOLE (near NUM.INT) | KA-STATE K5.1.01; CBSE-MID GP6.03 | v1.2 | Medium |
| `NUM.WHOLE.LARGE` | Read and compare large numbers in lakhs and crores and in millions, and convert between the two systems | 6 | *new* NUM.WHOLE | CBSE-MID GP7.I.01 | v1.2 | Low |
| `NUM.WHOLE.ESTIMATE` | Round whole numbers to the nearest 10, 100 or 1000 and estimate sums and products | 6 | *new* NUM.WHOLE | CBSE-MID GP6.03 | v1.2 | Low |
| `NUM.WHOLE.ADD-SUBTRACT` | Add and subtract multi-digit whole numbers with carrying and borrowing, in word problems | 5 | *new* NUM.WHOLE | KA-STATE K5.1.02, K5.1.03 | v1.2 | Medium |
| `NUM.WHOLE.MULTIPLY` | Multiply multi-digit whole numbers (up to 3-digit by 3-digit) | 5 | *new* NUM.WHOLE | KA-STATE K5.2.01 | v1.2 | Medium |
| `NUM.WHOLE.LONG-DIVISION` | Divide by long division, keeping the zeros in the quotient, and interpret the remainder | 5 | *new* NUM.WHOLE | KA-STATE K5.2.02 (ASER's division task: about two in three rural Karnataka class 6–8 children fail it) | v1.2 | High |
| `NUM.WHOLE.MENTAL` | Use mental strategies (compensation, doubling and halving, splitting) for quick calculation | 5 | *new* NUM.WHOLE | KA-STATE K5.2.03 | v1.2 | Low |
| `NUM.WHOLE.BASES` | Write a number in another base and explain place value as powers of the base | 8 | *new* NUM.WHOLE | CBSE-MID GP8.I.03 | v1.2 | Low |
| `NUM.INT.ORDER` | Place integers on the number line and order them, including negatives | 6 | NUM.INT | CBSE-MID GP6.10 | v1.2 | Medium |
| `NUM.FACT.DIVISIBILITY` | Test divisibility by 2, 3, 4, 5, 6, 8, 9, 10 and 11 without dividing | 6 | NUM.FACT | CBSE-MID GP6.05, GP8.I.05 | v1.2 | Medium |
| `NUM.FRAC.MEANING` | Read a fraction as equal parts of a whole or of a set, and place it on the number line | 5 | NUM.FRAC | KA-STATE K5.1.05; CBSE-MID GP6.07 | v1.2 | High (PARAKH 2024: 29% of class 6 on fractions) |
| `NUM.FRAC.COMPARE` | Compare and order fractions with common denominators, equivalent fractions or benchmarks such as ½ | 5 | NUM.FRAC | KA-STATE K5.1.05; CBSE-MID GP6.07 | v1.2 | High |
| `NUM.DEC.COMPARE` | Compare and order decimals by place value, not by how many digits they have | 6 | NUM.DEC | CBSE-MID GP7.I.03; KA-STATE K5.2.04 | v1.2 | High (HBCSE's "longer is larger" errors) |
| `NUM.RATIO.SIMPLE-INTEREST` | Find simple interest PRT/100, the amount, and any one of P, R and T from the others | 7 | NUM.RATIO | NCERT-2022 class 7 ch 7; the prerequisite of compound interest and recurring deposits | v1.2, v1.1 | Medium |
| `NUM.RATIO.COMPOUND-INTEREST` | Find the amount and compound interest for yearly or half-yearly compounding, compare it with simple interest, and model growth and depreciation | 9 | NUM.RATIO | CISCE-ICSE IX.2 (★ deltas switch 4a) | v1.1 | High (ICSE destination) |
| `NUM.RATIO.GST` | Work out GST (CGST + SGST) on a sale after discount, the price paid and reverse problems | 10 | NUM.RATIO | CISCE-ICSE X.1-i | v1.1 | Medium |
| `NUM.RATIO.RECURRING-DEPOSIT` | Find the interest and maturity value of a recurring deposit | 10 | NUM.RATIO | CISCE-ICSE X.1-ii | v1.1 | Medium |
| `NUM.RATIO.SHARES` | Work with shares and dividends: face and market value, dividend, income and the rate of return | 10 | NUM.RATIO | CISCE-ICSE X.1-iii | v1.1 | Medium |
| `NUM.RATIO.PROPERTIES` | Use continued and mean proportion and the componendo, dividendo, alternendo and invertendo properties | 10 | NUM.RATIO | CISCE-ICSE X.2-iii | v1.1 | Medium |
| `NUM.ALGO.STEPS` | Follow, trace and write a short step-by-step algorithm (moves of the Tower of Hanoi, a sorting or search rule) | 9 | *new* NUM.ALGO (near NT.DIV.GCD, grade 14) | CBSE-2026-27 IX.03 (Ganita Manjari ch 11, computational thinking) | v1.1 | Low (not examined as a unit) |

### Algebra (ALG, SEQ, FUN, CMB, CPX)

| Suggested id | Skill (our words) | Grade | Closest cluster | Needed by | Route | Priority |
|---|---|---|---|---|---|---|
| `ALG.LINSYS.LINEAR-MODEL` | Model a quantity that changes by a fixed amount each step with y = ax + b, read a as the rate and b as the start value, and tell growth from decay | 9 | ALG.LINSYS | CBSE-2026-27 IX.02 (★ switch 3, slope row) | v1.1 | Medium |
| `ALG.LINSYS.CROSS-MULTIPLY` | Solve a pair of linear equations by the cross-multiplication rule | 9 | ALG.LINSYS | CISCE-ICSE IX.3-iii (★ switch 4a) | v1.1 | Low |
| `ALG.QUAD.REDUCIBLE` | Solve equations that become quadratic after a substitution (in x², x + 1/x, √x or aˣ) | 11 | ALG.QUAD | CISCE-ISC XI.05 | v1.1 | Low |
| `ALG.QUAD.COMMON-ROOTS` | Find the condition for two quadratic equations to share a root | 11 | ALG.QUAD | CISCE-ISC XI.05 | v1.1 | Low |
| `ALG.QUAD.FUNCTION` | Sketch y = ax² + bx + c from its vertex, axis and roots, find its greatest or least value, and decide its sign for every x | 11 | ALG.QUAD (near FUN.GRAPH.STANDARD) | CISCE-ISC XI.06 | v1.1 | Low |
| `ALG.INEQ.TWO-VARIABLE` | Shade the half-plane of a linear inequality in x and y, and the region a system of them defines | 11 | ALG.INEQ | CBSE-2026-27 XI.05 (formative only); needed by `LP.GRAPH.*` | v1.1 | Medium (with LP) |
| `ALG.PROOF.INDUCTION` | Prove a statement for every natural number by mathematical induction | 11 | *new* (no cluster) | CBSE XI, formative only (CBSE-XI p.6); not mapped | v1.1 | Low |
| `SEQ.PATTERN.EXTEND` | Continue a number or shape pattern and describe its rule in words | 5 | SEQ.PATTERN | KA-STATE K5.2.10; CBSE-MID GP6.01 | v1.2 | Medium |
| `SEQ.PATTERN.DIFFERENCES` | Sum a series by the method of differences | 11 | SEQ.PATTERN | CBSE-ADV ADV-IX.6; CISCE-ISC XI.10 | v1.1 | Low |
| `SEQ.PROG.MEANS` | Insert arithmetic and geometric means between two numbers, and use AM ≥ GM | 11 | SEQ.PROG | CBSE-2026-27 XI.08 and KSEAB-PUC XI.08 (examined); CISCE-ISC XI.10 | v1.1 | Medium |
| `FUN.REL.TYPES` | Decide whether a relation is reflexive, symmetric or transitive, and recognise an equivalence relation | 12 | FUN.REL | CBSE-2026-27 XII.01; KSEAB-PUC XII.01; CISCE-ISC XII.01 | v1.1 | Medium (examined on all three boards) |
| `FUN.EXPLOG.COMMON` | Compute with common (base-10) logarithms: tables or a calculator, characteristic and mantissa, antilogarithms, products, quotients and powers | 9 | FUN.EXPLOG | CISCE-ICSE IX.3-v (log means base 10); ICSE X allows log tables; CBSE-ADV ADV-IX.2 | v1.1 | Medium |
| `CMB.COUNT.CIRCULAR` | Count circular arrangements, including necklace-type ones | 11 | CMB.COUNT | CISCE-ISC XI.08 | v1.1 | Low |
| `CPX.ALGEBRA.SQUARE-ROOT` | Find the square roots of a complex number a + ib | 11 | CPX.ALGEBRA | CISCE-ISC XI.04 | v1.1 | Low |
| `CPX.FORM.CUBE-ROOTS-OF-UNITY` | Use 1, ω and ω², with 1 + ω + ω² = 0 and ω³ = 1, to simplify expressions | 11 | CPX.FORM | CISCE-ISC XI.04 | v1.1 | Low |

### Geometry (GEOM, CG, S3)

Most of the school geometry of classes 7–10 has no skill yet, because v1 (lateral entry) needed only Pythagoras, similarity and the tangent fact. These are the largest group, and every board examines them.

| Suggested id | Skill (our words) | Grade | Closest cluster | Needed by | Route | Priority |
|---|---|---|---|---|---|---|
| `GEOM.ANGLE.MEASURE` | Name, measure and draw angles with a protractor, and classify them as acute, right, obtuse, straight or reflex | 5 | GEOM.ANGLE (a prerequisite for the root GEOM.ANGLE.PAIRS) | KA-STATE K5.1.06; CBSE-MID GP6.02 | v1.2 | Medium |
| `GEOM.CIRCLE.VOCABULARY` | Name centre, radius, diameter and circumference, use d = 2r, and draw a circle of given radius with compasses | 5 | *new* GEOM.CIRCLE (GEOM.SHAPE.CIRCLE-PARTS is class 10) | KA-STATE K5.1.07 | v1.2 | Low |
| `GEOM.SYM.LINE` | Find lines of symmetry and the order of rotational symmetry of a figure | 6 | *new* GEOM.SYM | KA-STATE K5.2.08; CBSE-MID GP6.09 | v1.2 | Low |
| `GEOM.CONSTRUCT.BASIC` | With ruler and compasses, construct a perpendicular bisector, an angle bisector, a copy of an angle and a triangle from given parts | 7 | *new* GEOM.CONSTRUCT | CBSE-MID GP6.08, GP7.I.07, GP7.II.06 | v1.2 | Low (needs sketch or manual items) |
| `GEOM.TRI.CONGRUENCE` | Decide whether two triangles are congruent by SSS, SAS, ASA, AAS or RHS, use congruence to prove equal sides and angles, and see why SSA fails | 9 | *new* GEOM.TRI (near GEOM.SHAPE) | CBSE-MID GP7.II.01; KSEAB IX.07; CBSE-2026-27 IX.09; CISCE-ICSE IX.4-i-a | v1.1, v1.2 | High |
| `GEOM.TRI.ISOSCELES` | Use "equal sides are opposite equal angles" and its converse | 9 | *new* GEOM.TRI | KSEAB IX.07; CBSE-2026-27 IX.09; CISCE-ICSE IX.4-i-a | v1.1 | Medium |
| `GEOM.TRI.INEQUALITY` | Use the triangle inequality (two sides together exceed the third) and "the greater side is opposite the greater angle" | 7 | *new* GEOM.TRI | CBSE-MID GP7.I.07; CISCE-ICSE IX.4-i-b (★ switch 4a) | v1.1, v1.2 | Medium |
| `GEOM.TRI.CENTROID` | Use that the three medians of a triangle meet at one point that divides each in the ratio 2 : 1 | 9 | *new* GEOM.TRI | CBSE-2026-27 IX.10 (★ switches 3, 4b) | v1.1 | Medium |
| `GEOM.PROOF.EUCLID` | Tell definitions, axioms, postulates and theorems apart, and justify simple statements from Euclid's postulates | 9 | *new* GEOM.PROOF | CBSE-2026-27 IX.07; KSEAB IX.05 (★ switch 4b) | v1.1 | Low |
| `GEOM.PROOF.CONVERSE` | Write the converse of an if–then statement, decide whether it is true, and disprove a claim with a counterexample | 9 | *new* GEOM.PROOF | CBSE-2026-27 IX.09; KSEAB IX.A1, X.A1 (★ switch 3) | v1.1 | Medium |
| `GEOM.QUAD.TYPES` | Classify quadrilaterals (parallelogram, rhombus, rectangle, square, kite, trapezium) by their properties, and use the 360° angle sum | 8 | *new* GEOM.QUAD | CBSE-MID GP8.I.04; NCERT-2022 class 8 ch 3 | v1.2 | Medium |
| `GEOM.QUAD.POLYGON-ANGLES` | Find the interior and exterior angle sums of a polygon and the angles of a regular polygon | 8 | *new* GEOM.QUAD | NCERT-2022 class 8 ch 3; CISCE-ICSE IX.4-ii-a | v1.1, v1.2 | Low |
| `GEOM.QUAD.PARALLELOGRAM` | Prove and use the properties of a parallelogram, and the conditions that make a quadrilateral one | 9 | *new* GEOM.QUAD | KSEAB IX.08; CBSE-2026-27 IX.10; CISCE-ICSE IX.4-ii-a | v1.1 | High |
| `GEOM.QUAD.MIDPOINT-THEOREM` | Use the midpoint theorem (the segment joining two midpoints is parallel to the third side and half of it) and its converse | 9 | *new* GEOM.QUAD | KSEAB IX.08; CBSE-2026-27 IX.10; CISCE-ICSE IX.4-i-c | v1.1 | High |
| `GEOM.QUAD.INTERCEPT` | Use the equal intercept theorem for three or more parallel lines | 9 | *new* GEOM.QUAD | CISCE-ICSE IX.4-i-c (★ switch 4a) | v1.1 | Medium |
| `GEOM.QUAD.AREA-THEOREMS` | Use that parallelograms (and triangles) on the same base and between the same parallels have equal area, and that a median halves a triangle | 9 | *new* GEOM.QUAD (near MENS.AREA.POLYGONS) | CISCE-ICSE IX.4-ii-c (★ switch 4a); CBSE-2026-27 IX.12 | v1.1 | Medium |
| `GEOM.CIRCLE.CHORDS` | Use that the perpendicular from the centre bisects a chord, that equal chords are equidistant from the centre, and that one circle passes through three non-collinear points | 9 | *new* GEOM.CIRCLE (near GEOM.SHAPE.CIRCLE-PARTS) | KSEAB IX.09; CBSE-2026-27 IX.11; CISCE-ICSE IX.4-iii | v1.1 | High |
| `GEOM.CIRCLE.CIRCUMCIRCLE` | Find the circumcentre as the meeting point of perpendicular bisectors, and say where it lies for acute, right and obtuse triangles | 9 | *new* GEOM.CIRCLE | CBSE-2026-27 IX.11 (★ switch 3) | v1.1 | Medium |
| `GEOM.CIRCLE.ANGLES` | Use that the angle at the centre is twice the angle on the circle, that angles in the same segment are equal and that the angle in a semicircle is right | 9 | *new* GEOM.CIRCLE | KSEAB IX.09; CBSE-2026-27 IX.11 (★ switch 4b); CISCE-ICSE X.3-c | v1.1 | High |
| `GEOM.CIRCLE.CYCLIC` | Use that opposite angles of a cyclic quadrilateral add to 180°, and the converse to show points are concyclic | 9 | *new* GEOM.CIRCLE | KSEAB IX.09; CBSE-2026-27 IX.11; CISCE-ICSE X.3-c | v1.1 | High |
| `GEOM.CIRCLE.TANGENT-SECANT` | Use the intersecting-chords and tangent–secant products (PA · PB = PT²) | 10 | *new* GEOM.CIRCLE | CISCE-ICSE X.3-c | v1.1 | Medium |
| `GEOM.CIRCLE.ALTERNATE-SEGMENT` | Use the alternate segment theorem and the facts about touching circles | 10 | *new* GEOM.CIRCLE | CISCE-ICSE X.3-c | v1.1 | Medium |
| `GEOM.SHAPE.SIMILAR-AREAS` | Use that the areas of similar triangles are in the ratio of the squares of corresponding sides, including maps and models | 10 | GEOM.SHAPE | CISCE-ICSE X.3-a | v1.1 | Medium |
| `GEOM.CONSTRUCT.POLYGONS` | Construct quadrilaterals, parallelograms, a rhombus and a regular hexagon from given measurements | 9 | *new* GEOM.CONSTRUCT | CISCE-ICSE IX.4-ii-b (★ switch 4a; ICSE X constructions build on it) | v1.1 | Medium |
| `GEOM.CONSTRUCT.LOCI` | Describe and construct loci: a circle, the perpendicular bisector, the angle bisector, and points satisfying two conditions | 10 | *new* GEOM.CONSTRUCT | CISCE-ICSE X.3-b | v1.1 | Medium |
| `GEOM.CONSTRUCT.CIRCLES` | Construct tangents from an external point, the circumcircle and incircle of a triangle, and a regular hexagon in a circle | 10 | *new* GEOM.CONSTRUCT | CISCE-ICSE X.3-d | v1.1 | Medium |
| `CG.PLANE.REFLECT` | Reflect a point in the x-axis, the y-axis, the lines x = a and y = a, and the origin, and find invariant points | 10 | CG.PLANE | CISCE-ICSE X.2-vii-a; CBSE-ADV ADV-IX.4 | v1.1 | Medium |
| `CG.LINE.FAMILIES` | Shift the origin, write the family of lines through an intersection, find the bisectors of the angles between two lines, and set up simple loci | 11 | CG.LINE | CISCE-ISC XI.11 | v1.1 | Low |
| `CG.CONIC.CIRCLE-POSITIONS` | Find the tangent to a circle at a point, the condition for a line to touch a circle, and the relative position of two circles | 11 | CG.CONIC | CISCE-ISC XI.12 | v1.1 | Low |
| `S3.PLANE.EQUATION` | Write the vector and Cartesian equations of a plane (normal form, through three points, through a line) | 12 | *new* S3.PLANE | CISCE-ISC XII.10 (CBSE dropped planes in 2022) | v1.1 | Low |
| `S3.PLANE.ANGLE-DISTANCE` | Find the angle between two planes or a line and a plane, and the distance of a point from a plane | 12 | *new* S3.PLANE | CISCE-ISC XII.10 | v1.1 | Low |

### Mensuration (MENS)

| Suggested id | Skill (our words) | Grade | Closest cluster | Needed by | Route | Priority |
|---|---|---|---|---|---|---|
| `MENS.UNITS.CONVERT` | Measure length, mass and capacity, and convert between metric units, including area and volume units | 5 | *new* MENS.UNITS | KA-STATE K5.1.08, K5.2.06 | v1.2 | High (PARAKH 2024: 38% of class 6 on conversions) |
| `MENS.UNITS.TIME` | Read clock time and find durations across noon and midnight, and use calendars | 5 | *new* MENS.UNITS | KA-STATE K5.2.07 | v1.2 | Medium (ASER 2023: about 45% of 14–18-year-olds) |
| `MENS.UNITS.MONEY` | Calculate with rupees and paise in bills and rates | 5 | *new* MENS.UNITS | KA-STATE K5.2.05 | v1.2 | Low |
| `MENS.SOLID.NETS` | Count faces, edges and vertices, match solids to their nets, and draw views of simple solids | 6 | MENS.SOLID | KA-STATE K5.2.09; CBSE-MID GP8.II.11; NCERT-2022 class 7 ch 13 | v1.2 | Low |
| `MENS.AREA.BRAHMAGUPTA` | Use Brahmagupta's formula for the area of a cyclic quadrilateral, with Heron's formula as the case of a zero side | 9 | MENS.AREA | CBSE-2026-27 IX.12 (★ switches 3, 4b) | v1.1 | Medium |
| `MENS.SOLID.PYRAMID` | Find the slant height, surface area and volume (⅓ × base × height) of a right pyramid with a square or rectangular base | 9 | MENS.SOLID | CBSE-2026-27 IX.13 (★ switches 3, 4b) | v1.1 | Medium |

### Data and probability (DATA, PROB)

| Suggested id | Skill (our words) | Grade | Closest cluster | Needed by | Route | Priority |
|---|---|---|---|---|---|---|
| `DATA.REP.PICTOGRAPH` | Read and draw a pictograph with a key, including part symbols | 5 | DATA.REP (could join DATA.REP.GRAPHS) | CBSE-MID GP6.04 | v1.2 | Low |
| `DATA.REP.QUESTION` | Frame a statistical question and decide what data would answer it | 9 | DATA.REP | CBSE-2026-27 IX.14 | v1.1 | Low |
| `DATA.REP.STACKED-BAR` | Draw and read stacked and 100% stacked bar graphs, and compare parts across groups | 9 | DATA.REP | CBSE-2026-27 IX.14 (★ switches 3, 4b) | v1.1 | Medium |
| `DATA.REP.CLASS-BOUNDARIES` | Tell class limits from class boundaries, turn inclusive classes (10–19) into continuous ones (9.5–19.5), and find the class size | 9 | DATA.REP (near DATA.REP.FREQUENCY) | CISCE-ICSE IX.5 (★ switch 4a; ICSE X histograms and ogives need it) | v1.1 | Medium |
| `DATA.REP.OGIVE` | Draw a less-than cumulative frequency curve and read the median, the quartiles and the interquartile range from it | 10 | DATA.REP | CISCE-ICSE X.6; a bridge to the median formula for switch 2 | v1.1 | Medium |
| `DATA.CENT.HISTOGRAM-MODE` | Estimate the mode of grouped data from the tallest bar of a histogram by the crossed-lines method | 10 | DATA.CENT | CISCE-ICSE X.6 | v1.1 | Low |
| `DATA.CENT.WEIGHTED-MEAN` | Find a weighted average Σwx/Σw, decide when weighting is needed, and combine the means of groups of different sizes | 9 | DATA.CENT (same arithmetic as DATA.CENT.GROUPED-MEAN, with weights for frequencies) | CBSE-2026-27 IX.14 (★ switches 3, 4b) | v1.1 | Medium |
| `DATA.DISP.COMBINED` | Find the combined mean and standard deviation of two groups | 11 | DATA.DISP | CISCE-ISC XI.16 | v1.1 | Low |
| `PROB.BASIC.CHANCE` | Describe events as impossible, unlikely, even, likely or certain, place them on a 0–1 scale, and tell fair from unfair games | 6 | PROB.BASIC (a prerequisite for the root PROB.BASIC.SAMPLE-SPACE) | Catch-up F20 (no class 6–8 book teaches it); the probability scale in CBSE-2026-27 IX.15 | v1.2 | Medium |
| `PROB.RV.MEAN` | Write the probability distribution of a discrete random variable and find its mean | 12 | *new* PROB.RV | CISCE-ISC XII.12 (CBSE dropped it in 2022) | v1.1 | Low |

### Trigonometry (TRIG)

| Suggested id | Skill (our words) | Grade | Closest cluster | Needed by | Route | Priority |
|---|---|---|---|---|---|---|
| `TRIG.RATIO.COMPLEMENTARY` | Use sin(90° − θ) = cos θ and the other complementary-angle relations for acute angles | 9 | TRIG.RATIO (TRIG.CIRCLE.ALLIED covers it for any angle in class 11) | CISCE-ICSE IX.7 (the old NCERT X section was removed in 2022) | v1.1 | Medium |

### Linear programming (new strand LP)

| Suggested id | Skill (our words) | Grade | Closest cluster | Needed by | Route | Priority |
|---|---|---|---|---|---|---|
| `LP.GRAPH.FEASIBLE-REGION` | Turn a two-variable optimisation problem into an objective and linear constraints, and draw the feasible region | 12 | *new* strand LP (near ALG.INEQ; needs `ALG.INEQ.TWO-VARIABLE`) | CBSE-2026-27 XII.12; KSEAB-PUC XII.12; CISCE-ISC XII.11 | v1.1 | Medium (examined on all three boards; no lateral goal course uses it) |
| `LP.GRAPH.OPTIMISE` | Find the optimum by the corner-point method, including unbounded regions | 12 | *new* strand LP | as above | v1.1 | Medium |

## Counts

85 suggested skills: 20 number, 15 algebra, 31 geometry, 6 mensuration, 10 data and probability, 1 trigonometry, 2 linear programming. By route: 25 only for Catch-up (v1.2), 56 only for the board switches (v1.1), and 4 for both. By priority: 12 High, 43 Medium, 30 Low. The High dozen (congruence, parallelograms and the midpoint theorem, chords, circle angles and cyclic quadrilaterals, compound interest, long division, fractions and decimals by size, unit conversions) would fill most of the empty units in classes 7–10.

## Notes for the skill authors

- **Tag fix:** `DATA.DISP.QUARTILE` is tagged `diploma-only`, but ICSE X teaches quartiles and the IQR from an ogive (CISCE-ICSE X.6). Drop the tag.
- **Description tweak:** `CG.PLANE.SECTION` could name the centroid of a triangle from its vertices, which ICSE X teaches with the section formula.
- **Roots get prerequisites:** the v1.2 skills above (`NUM.WHOLE.*`, `NUM.FRAC.MEANING`, `GEOM.ANGLE.MEASURE`, `MENS.UNITS.CONVERT`, `PROB.BASIC.CHANCE`) are the natural prerequisites of today's `foundation-root` skills (NUM.INT.OPS, NUM.FRAC.EQUIVALENT, GEOM.ANGLE.PAIRS, MENS.AREA.POLYGONS, DATA.REP.FREQUENCY, PROB.BASIC.SAMPLE-SPACE). Once they exist, those roots can lose the tag.
- **Mapping follow-up:** when a skill above is added, put it in the unit named in "Needed by" (the unit's comment already names it) and re-run the route check in `deltas.md` ("Mapping notes").
