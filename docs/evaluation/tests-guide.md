# Writing the pilot's tests: a guide for faculty

Thank you for writing the tests for this pilot. It compares, for the same students, learning one topic with Cognify (an AI tutor) and a matched topic the usual way (pilot-protocol.md). Your tests are the whole measurement, so they matter more than anything else in the study. This guide asks for about `[4–6]` hours of work per topic.

**Please write the tests before any session runs, and don't look at the Cognify lessons first.** Tests written to match the tutor would favour it.

## 1. What to write, per topic

| Piece | How many | Notes |
|---|---|---|
| Parallel test forms A and B | 10–15 questions each | Form C as well, if you can: it becomes the delayed test |
| Practice problems | 6–8 | Used in both conditions; different from every test question |
| Marking scheme | one per form | Marks per question, method and answer marks, what earns partial credit |
| List of subtopics | one | Exactly what the tests cover; the lesson and the usual-way resources cover the same list |

Use your own questions. Don't copy questions or worked examples from NCERT, KTBS, VTU, DTE, RVCE or any other textbook or past paper: those are under copyright, and students may have seen them. Standard question *shapes* are fine ("express … in partial fractions"); the numbers and wording should be yours.

## 2. The blueprint: three kinds of question

Each form has the same blueprint, roughly:

| Kind | Share | What it checks | Example (partial fractions) |
|---|---|---|---|
| **Prerequisite** | 2–3 questions, about 20% of the marks | The earlier skills the topic rests on. Shows whether a gain comes from the topic itself or from repaired foundations (the gap Cognify looks for) | Factorise a quadratic; solve two simultaneous equations; divide one polynomial by another |
| **Near** | 6–8 questions, about 55% | The topic as taught: the standard cases, each in a fresh example | Each case of decomposition; integrating a decomposed fraction |
| **Transfer** | 2–3 questions, about 25% | Using the idea where it wasn't drilled: a disguised form, a choice of method, a step further | An integral that needs a substitution first; deciding whether partial fractions are needed at all |

Order the questions from easier to harder within each form, and give both forms the same order.

## 3. What makes two forms parallel

Write each question on form A, then its **twin** on form B:
- the same kind, the same case and the same number of steps;
- different numbers, chosen so the arithmetic is no harder (whole-number constants on both, or fractions on both);
- the same marks, and the same marking rule;
- an answer of the same shape (if A's answer has two log terms, so does B's).

Then check the pair: work both forms yourself, timing each, and if you can, give them to 3–5 students who are *not* in the pilot (or to colleagues). If one form comes out more than about 10% harder, swap or rework the questions that differ. The analysis also reports a pre-test balance check, but by then it's too late to fix the forms.

**Form order is counterbalanced** (pilot-protocol.md, section 5): half the students get A before the lesson and B after it, the other half the reverse. So a slightly harder form doesn't favour either condition, but a large difference still adds noise.

## 4. Length, timing and format

- 10–15 questions per form; 15 minutes for each test, the same limit for pre, post and delayed. If your questions need longer, make it 20 minutes for all three and tell the organiser, who lengthens the sessions.
- Written answers on the question paper, working shown. State on the paper whether calculators are allowed (the same for all three tests).
- Language: the language the students are examined in `[English]`. For school students in a Kannada-medium school, a Kannada version (checked by a second teacher) is fine, as long as everyone on that track gets the same language.
- Each paper has a cover sheet with a **script number only**: no name, no participant code, no "pre" or "post" and no condition (section 6). The cover sheet also asks: "Have you studied this topic outside the sessions since the last test? yes / no".

## 5. Marking scheme

Write it with the questions. For each question:
- the marks, and what earns each one: usually a method mark for a correct setup and an answer mark for a correct result;
- what partial credit is possible, with an example;
- the decisions that otherwise cause disagreements, written down once. For integration, decide whether a missing "+ C" loses a mark (pick one rule and keep it); whether an unsimplified but correct answer gets full marks (it should); and whether a correct answer with no working gets full marks (decide per question).

A missing answer and an "I don't know" both get 0.

## 6. Marking blind

The marker mustn't know whether a script was written before or after the lesson, or in which condition.

1. The organiser gives every script a random **script number** and keeps the list (script number → participant code, test occasion, condition, form) away from the marker.
2. The marker marks all of one topic's scripts in a shuffled pile, pre, post and delayed mixed together, question by question (question 1 on every script, then question 2…). This keeps the standard steady.
3. Marks go onto a marking sheet by script number and question.
4. **Second marking:** a second marker marks a random 20% of scripts (all of them, if possible) without seeing the first marks. Report the share of scripts whose totals agree within 1 mark, and the correlation between the two markers' totals. Discuss any script that differs by more than 2 marks; the agreed mark is used and the change recorded.
5. Only then does the organiser use the script list to fill in the marks sheet (data-and-analysis.md).

## 7. A worked template: partial fractions (lateral entry)

An illustration of the blueprint with one twin pair per row. The questions are written for this guide, not taken from any book. A real form has 10–15 questions; please write your own.

| # | Kind | Form A | Form B | Marks |
|---|---|---|---|---|
| 1 | Prerequisite | Factorise x² − x − 6. *Answer:* (x − 3)(x + 2) | Factorise x² + x − 12. *Answer:* (x + 4)(x − 3) | 1 |
| 2 | Prerequisite | Solve A + B = 3, 2A − B = 0. *Answer:* A = 1, B = 2 | Solve A + B = 4, A − 3B = 0. *Answer:* A = 3, B = 1 | 1 |
| 3 | Prerequisite | Divide x² + 3x + 5 by x + 1. *Answer:* x + 2, remainder 3 | Divide x² − 2x + 4 by x − 1. *Answer:* x − 1, remainder 3 | 1 |
| 4 | Near: distinct linear | Express (5x + 1)/((x − 1)(x + 1)) in partial fractions. *Answer:* 3/(x − 1) + 2/(x + 1) | Express (7x − 1)/((x − 1)(x + 2)) in partial fractions. *Answer:* 2/(x − 1) + 5/(x + 2) | 2 |
| 5 | Near: repeated linear | Express (3x + 5)/(x + 1)². *Answer:* 3/(x + 1) + 2/(x + 1)² | Express (2x + 7)/(x + 2)². *Answer:* 2/(x + 2) + 3/(x + 2)² | 2 |
| 6 | Near: irreducible quadratic | Express (x² + x + 2)/((x + 1)(x² + 1)). *Answer:* 1/(x + 1) + 1/(x² + 1) | Express (2x² + x + 3)/((x − 1)(x² + 2)). *Answer:* 2/(x − 1) + 1/(x² + 2) | 2 |
| 7 | Near: integrate | Find ∫ (5x + 1)/((x − 1)(x + 1)) dx. *Answer:* 3 ln\|x − 1\| + 2 ln\|x + 1\| + C | Find ∫ (7x − 1)/((x − 1)(x + 2)) dx. *Answer:* 2 ln\|x − 1\| + 5 ln\|x + 2\| + C | 2 |
| 8 | Transfer: a disguised form | Find ∫ dx/(x² − 4). *Answer:* ¼ ln\|(x − 2)/(x + 2)\| + C | Find ∫ dx/(x² − 9). *Answer:* ⅙ ln\|(x − 3)/(x + 3)\| + C | 2 |
| 9 | Transfer: substitution first | Find ∫ eˣ/((eˣ + 1)(eˣ + 2)) dx. *Answer:* ln((eˣ + 1)/(eˣ + 2)) + C | Find ∫ cos x/((sin x + 1)(sin x + 3)) dx. *Answer:* ½ ln\|(sin x + 1)/(sin x + 3)\| + C | 3 |
| 10 | Transfer: choosing a method | Does ∫ 2x/(x² + 1) dx need partial fractions? Find it. *Answer:* No: substitute u = x² + 1; ln(x² + 1) + C | Does ∫ 3x²/(x³ + 8) dx need partial fractions? Find it. *Answer:* No: u = x³ + 8; ln\|x³ + 8\| + C | 2 |

Marking scheme for row 4 (2 marks): 1 for the correct form A/(x − 1) + B/(x + 1) with an attempt to find the constants, 1 for both constants right. Row 7: 1 for the decomposition (it may be quoted from row 4), 1 for both logarithms with moduli.

The same blueprint for **integration by parts**, in brief:
- *prerequisite:* differentiate x² sin x (product rule); ∫ cos 3x dx; ∫ e²ˣ dx;
- *near:* ∫ x eˣ dx = (x − 1)eˣ + C; ∫ x cos x dx = x sin x + cos x + C; ∫ ln x dx = x ln x − x + C; ∫ x² eˣ dx = (x² − 2x + 2)eˣ + C (twice); ∫₀¹ x eˣ dx = 1;
- *transfer:* ∫ eˣ sin x dx = ½eˣ(sin x − cos x) + C (the integral comes back); ∫ x sec²x dx, where u = x must be chosen over u = sec²x.

And for the **Catch-up** pair (classes 8–10), in brief:
- *fractions:* prerequisite (multiples and factors; simplifying 12/18), near (2/3 + 1/4; 3/4 − 2/5; 2/3 × 9/10; 3/5 ÷ 6/7; ¾ of 48), transfer (a recipe scaled by 2½; which is bigger, 5/8 or 7/12, and how you know);
- *linear equations:* prerequisite (integers: −3 + 7, 4 × (−2); expanding 3(x − 2)), near (2x + 5 = 17; 5x − 3 = 2x + 9; 4(x − 1) = 3x + 2), transfer (a word problem: three consecutive numbers that add to 72; spotting the error in a worked solution). If the topics' order is not fixed, keep fractions out of the linear-equations test (pilot-protocol.md, section 3).

## 8. Checklist before handing over

- [ ] Forms A and B (and C) follow the same blueprint, twin by twin, with the same marks.
- [ ] Every answer checked by working it out; for algebra and calculus, ideally checked a second way (substituting a number, or differentiating the answer).
- [ ] The marking scheme covers partial credit and the "+ C", simplification and no-working rules.
- [ ] Timed: each form fits the limit with a margin for a slower student.
- [ ] 6–8 practice problems, none of them a test question in disguise.
- [ ] The subtopic list matches what the questions test.
- [ ] Nothing copied from a textbook or past paper.
