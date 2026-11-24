# The knowledge graph

This folder holds Cognify's maths skill graph (plan §4): the skills, their prerequisite edges, how each curriculum maps onto them, the student routes, and our own practice items. Each item has an answer that code has checked. Version 1 is the lateral-entry route (Karnataka diploma → engineering, ≈ 300–400 skills; plan §4.2).

It is written by hand in YAML so every change can be reviewed in a diff. `npm run graph:check` validates it, and `npm run graph:build` compiles it into `build/`, which the bridge loads.

```
graph/
  README.md                       this guide
  src/frameworks.yaml             the curricula we map to (DTE-C20, VTU-2025, …)
  src/skills/<file>.yaml          strands, clusters and skills; pass a of the edges (requires:)
  src/edges-pass-b/<file>.yaml    an independent second pass of edges (written later)
  src/mappings/<framework>.yaml   which skills each curriculum unit covers, and how deeply
  src/routes.yaml                 student routes (origin → destination frameworks)
  items/<file>.yaml               our own questions, each proven right by the CAS
  glossary/maths-terms.yaml       key terms with Kannada and Hindi glosses (the languages team's file;
                                  graph:check reads only its ids, for skills' key_terms)
  build/                          compiled output (written by graph:build; committed)
  sources/                        notes on the documents we read (references only)
```

The skill and item files are `foundations`, `algebra`, `trigonometry`, `geometry`, `calculus` and `engineering`. Each author group owns one name in `src/skills/`, `src/edges-pass-b/` and `items/`. Ids are global, so you may require a skill from any file.

## Running the checks

From `bridge/` (run `npm install` there once):

```bash
npm run graph:check                                  # every error and warning, grouped by file and id, plus per-file counts
npm run graph:check -- --file algebra                # only algebra's files (skills, items, pass b); exit code for those only
npm run graph:check -- --summary                     # counts by problem code (useful while most skills are stubs)
npm run graph:check -- --errors-only                 # hide warnings
npm run graph:check -- --item ALG.QUAD.FORMULA.I3    # one item's check in detail, choice by choice
npm run graph:build                                  # check, then write build/ (refuses while any error remains)
```

For a check of your own that doesn't share `.build-graph` with anyone (several people editing at once), build privately and run the same CLI: `npx tsc -p tsconfig.graph.json --outDir .build-<name> && node .build-<name>/src/graph/graphCli.js check --file algebra`. The statistics report has its own command ("Statistics for the report", below).

- Both scripts compile only `bridge/src/graph` and `bridge/src/grading`, into `bridge/.build-graph/` (gitignored). They never touch `bridge/dist`, which the app runs.
- They take a few seconds for the whole graph, CAS checks included (most of it nested integrals). An item whose check takes over a second gets a warning.
- `graph:check` exits with 1 when there are errors. With `--file`, only errors in the matching files count.
- `--graph <folder>` checks another graph folder; the tests use this for their fixtures.
- `npm test` includes a test that fails while the real graph has errors, or while `build/` is out of date with `src/` and `items/`. Run `npm run graph:build` and commit `build/` with your change.

**Errors** stop the build: something is wrong or ambiguous. **Warnings** are worth a look: something is probably unfinished or suspicious. Every message names the file, the line, the record's id and the field, and ends with a stable code in brackets, such as `[dangling-reference]`. The codes are listed at the end of this guide.

## The licensing rules (plan §4.5)

- **Never copy NCERT, KTBS, VTU, DTE or RVCE text, exercises or PDFs into this folder.** NCERT's books are CC BY-NC-ND, KTBS's say "Not to be republished", and the syllabi carry no licence.
- **Topic lists and chapter, section and page references are facts.** Store them as references (`section_ref`), never as copied sentences. A unit's `title` is its name ("Differential calculus"), not the syllabus paragraph; graph:check warns when a title is over 120 characters.
- **Describe every skill in our own words.** Write every question yourself. Don't paraphrase a textbook exercise with new numbers; make up the situation.
- **Learning Commons** (CC BY 4.0) misconceptions and Coherence Map links may be reused with attribution. Record them in a skill's `alignments`. Avoid adapting OpenStax and Khan Academy (CC BY-NC-SA).

## YAML: three rules that save hours

1. **Put LaTeX in single quotes:** `answer: '\frac{1}{2}'`. Inside double quotes YAML eats backslashes, so `"\frac"` becomes a form feed and `"rac"`, and `"\theta"` a tab and `"heta"`. graph:check catches it (`[yaml-escape]`), but single quotes avoid it. To put a `'` inside single quotes, double it: `'doesn''t'`.
2. **Quote text with commas inside `{…}`:** `{skill: X, rationale: 'a, b and c come from it'}`. Unquoted, the comma ends the value, and graph:check warns about a field named `b`.
3. **Use a `|` block for a prompt longer than a line:**
   ```yaml
   prompt: |
     A tank holds 500 litres and drains at 20 litres a minute.
     Write the volume $V$ after $t$ minutes.
   ```

## Ids

Ids are permanent: once a skill is reviewed or a student has evidence on it, its id never changes. Rename the skill's `name`, never its `id`.

| Record | Format | Example |
|---|---|---|
| strand | capitals and digits | `ALG` |
| cluster | `<STRAND>.<CLUSTER>` | `ALG.QUAD` |
| skill | `<CLUSTER>.<SKILL>`; the last part may have hyphens | `ALG.QUAD.STANDARD-FORM` |
| misconception | `MIS.<skill id>.<NAME>` | `MIS.ALG.QUAD.FORMULA.SIGN-B` |
| item | `<skill id>.I<n>` | `ALG.QUAD.FORMULA.I3` |
| framework | capitals, digits, hyphens | `DTE-C20` |
| unit | letters, digits, `.`, `-`, `_`; unique in its framework | `20SC01T.U2` |
| route | lower-case words with hyphens | `lateral-c20` |

## frameworks.yaml

```yaml
frameworks:
  - id: DTE-C20
    board: DTE Karnataka
    name: Karnataka engineering diploma, C-20 curriculum
    version: C-20 (2020-21)
    level: diploma                 # diploma | school | be
    source:
      title: C-20 syllabus, Department of Technical Education, Government of Karnataka
      url: https://dtek.karnataka.gov.in/52/c-20-syllabus/kn
      retrieved: "2026-11-13"      # the day you read it, YYYY-MM-DD
      notes: what the document is, and anything unverified
```

## Skills: src/skills/&lt;file&gt;.yaml

```yaml
file: algebra                      # must match the file name
strands:
  - {id: ALG, name: Algebra}
clusters:
  - {id: ALG.QUAD, name: Quadratic equations, strand: ALG}
skills:
  - id: ALG.QUAD.FORMULA
    name: Solve a quadratic equation with the quadratic formula
    cluster: ALG.QUAD
    grade: 10                      # 5–12 school class; 13 = BE semester 1; 14 = BE semester 2
    kind: procedure                # concept | procedure | representation
    description: Read a, b and c from the standard form and substitute them into the formula.
    gateway: true                  # a hub many later skills depend on (mastery needs p ≥ 0.98)
    tags: []                       # foundation-root, diploma-only, proof, sketch, applied
    mastery_check: Solves three quadratics with the formula, one with irrational roots and one with a < 0.
    misconceptions:
      - id: MIS.ALG.QUAD.FORMULA.SIGN-B
        text: Uses +b instead of −b at the start of the formula.
        remediation: Write the formula first, then substitute b with its sign in brackets.
    requires:                      # DIRECT prerequisites only (see "Edges" below)
      - skill: ALG.QUAD.STANDARD-FORM
        strength: essential        # essential | helpful
        weight: 0.9                # how much of the prerequisite this skill uses, 0–1
        rationale: The formula needs a, b and c read off the standard form.
        passes: [a]                # optional; the default is [a]
    relates_to: [ALG.QUAD.FACTOR]  # alternatives with no order between them
    key_terms: [TERM.ALG.QUADRATIC_FORMULA, TERM.ALG.DISCRIMINANT]  # optional: glossary ids (see "Key terms")
    alignments: []                 # optional: [{system: CCSS, code: HSA-REI.B.4}]
    provenance: llm                # llm | expert | data
    confidence: 0.7                # our confidence in the skill as scoped, 0–1
    reviewed_by: null              # the reviewer's name once checked
    version: 1
```

- A **skill** is something you can teach in 15–30 minutes and check with one or two questions.
- A skill **without a `mastery_check` is a skeleton stub**. Stubs may leave out `description`, `misconceptions` and edges. Problems that would be errors on a full skill, such as too few items, are only warnings on a stub. Adding a `mastery_check` makes the skill full: it then needs a `description` and at least 3 items whose check passes.
- **Grades**: a diploma-only skill carries its school-equivalent grade plus the tag `diploma-only`. VTU's Additional Mathematics I/II is a compressed first year, so its skills carry 13–14.
- **Tags** with a meaning to graph:check:
  - `foundation-root` marks a deliberate starting point. Such a skill may have no prerequisites without an orphan warning, and routes may start from it.
  - `diploma-only` marks a skill taught only in the diploma.
- **Misconceptions** are real mistakes students make, written in our own words, with how to put them right. Mcq distractors point at them.

### Key terms

`key_terms` (optional) lists the words a student must know to learn the skill, as ids from `graph/glossary/maths-terms.yaml`: `key_terms: [TERM.ALG.QUADRATIC_FORMULA, TERM.ALG.DISCRIMINANT]`. The tutor glosses these first, in the student's language, when it explains the skill (plan §5 rule 22: "denominator = ಛೇದ / हर"); it finds other glossary terms in the text by itself, so list only the ones the skill is about.

- **Use ids that exist.** graph:check reads the glossary's ids (and nothing else in it: the glossary is the languages team's file, with its own checks) and reports an unknown id as an error, with the closest id as a suggestion: `key_terms TERM.ALG.STANDARD_FROM isn't in glossary/maths-terms.yaml (did you mean TERM.ALG.STANDARD_FORM?)` `[dangling-reference]`. Find ids with `grep -n "english: discriminant" graph/glossary/maths-terms.yaml`.
- **Most important first**, two to five of them, each once (a repeat is a warning and is kept once).
- **A term the glossary lacks** is the languages team's to add, with its Kannada and Hindi checked (docs/languages/glossary-method.md). Don't edit the glossary from a skill file, and don't invent an id: leave the term out, and say so in your notes.
- In `build/graph.json` every skill has `keyTerms`, a list of ids in the order written, `[]` when it has none. `nodes.jsonl` has it among the skill's properties.

## Edges

An edge `A requires B` means a student can't sensibly learn A without B.

- **Direct prerequisites only.** If A needs B and B needs C, A lists B, not C. graph:check finds every edge implied by a longer path, warns about it (`[redundant-edge]`) and drops it from the build. This is the transitive reduction: an edge is redundant when the prerequisite can be reached through any longer chain of edges.
- **essential** means it can't be done without the prerequisite. **helpful** means it's easier with it. A skill may have **at most 4 essential prerequisites**; more is an error. Make some helpful, or split the skill.
- **weight** (0–1) is how much of the prerequisite the skill uses: 0.9 for "the whole method runs on it", 0.2 for "comfort with symbols".
- **rationale** is one sentence on why. Reviewers read it.
- **No cycles.** A cycle is an error that shows the whole loop (`A → B → C → A`).
- **Grade order.** A prerequisite from a later grade gets a warning (`[later-grade-prerequisite]`). It's sometimes right, but usually backwards.
- **Orphans.** A skill with no prerequisite edges in either direction gets a warning, unless it's tagged `foundation-root`. `relates_to` doesn't count as an edge.
- **Routes reach foundations.** A destination skill above class 8 with no prerequisites can't be traced back to foundations, so graph:check warns (`[route-starts-high]`). Add its prerequisites, or tag it `foundation-root`.

### Passes and conf (plan §4.4)

Edges are proposed by independent passes, and agreement between passes is the evidence:

- **Pass a** is the `requires:` list inside the skills.
- **Pass b** is written later, separately, in `src/edges-pass-b/<file>.yaml`, ideally without looking at pass a:

  ```yaml
  file: algebra
  pass: b
  edges:
    - {skill: ALG.QUAD.FORMULA, requires: ALG.QUAD.STANDARD-FORM, strength: essential, weight: 0.8, rationale: 'a, b and c come from the standard form.'}
  ```

  A third pass goes in `edges-pass-c/`, and so on.

The compiler merges the passes into one edge per (skill, prerequisite):

| | |
|---|---|
| `conf` | **0.9** when two or more passes proposed it; **0.5** when one did. The learner model scales its inferences by `conf` (plan §6.2), so a one-pass edge counts for less until someone confirms it. |
| `strength` | the strongest any pass gave (essential beats helpful) |
| `weight` | the mean of the passes' weights |
| `rationales` | every pass's rationale, kept |

Expert review (plan §4.4 step 7) targets the gateway skills and the conf 0.5 edges first.

## Mappings: src/mappings/&lt;framework&gt;.yaml

```yaml
framework: DTE-C20                 # must be in frameworks.yaml; name the file after it
units:
  - id: 20SC01T.U3
    course_code: 20SC01T
    semester: 2                    # semester for diploma and BE frameworks, class for school
    unit: "3"
    title: Differential calculus   # the unit's name, never syllabus text
    section_ref: {doc: C-20 20SC01T syllabus, page: "4"}   # chapter, section, page as needed
    hours: 12
    covers:
      - {skill: DIF.IDEA.STANDARD, depth: core, order: 1}
      - {skill: DIF.RULE.PRODUCT, depth: core, order: 2}
      - {skill: LIM.IDEA.INTUITIVE, depth: intro, order: 3}
```

`depth` is **intro** (met, not mastered), **core** (taught and examined) or **extended** (beyond the core). `order` is the teaching order within the unit.

## Routes: src/routes.yaml

```yaml
routes:
  - id: lateral-c20
    name: Karnataka diploma (C-20) to VTU engineering, lateral entry
    track: lateral                 # lateral | board-switch | catch-up
    origin: [KSEAB-2026-27@9-10, DTE-C20]  # SSLC classes 9 and 10, then the whole diploma
    destination: [VTU-2025@1-2]            # the first-year BE courses
  - id: board-switch-kseab9-cbse10-2027
    name: Karnataka class 9 (2026-27) to CBSE class 10 (2027-28)
    track: board-switch
    origin: [NCERT-2022@6-8, KSEAB-2026-27@9]
    destination: [CBSE-2026-27@9]
```

**Origins and destinations are lists**: a route may start from several frameworks (school classes plus a diploma), and the deepest coverage among them counts.

**Class and semester bounds.** A framework is one board's syllabus across several classes, but a student's history stops somewhere in it. Without a bound, a student who left KSEAB after class 9 would be credited with its class 10 units. So any framework on a route may carry a bound:

| Written | Counts |
|---|---|
| `KSEAB-2026-27` | every unit of the framework |
| `KSEAB-2026-27@9` | only the units in class 9 |
| `NCERT-2022@6-8` | only the units in classes 6, 7 and 8 (`6–8` with an en dash works too) |

- The bound is a **class** for a school framework (1–12) and a **semester** for a diploma or BE one (1–8): it's compared with each unit's `class:` or `semester:`.
- The framework id before the `@` must be in frameworks.yaml, as always (`[dangling-reference]`).
- A bound that can't be read (`@nine`) or runs backwards (`@10-8`) is an error (`[bad-value]`); one outside the framework's classes or semesters is an error too (`[out-of-range]`).
- A bound that contains none of the framework's mapped units gets a warning (`[empty-bound]`): it counts for nothing, so it's probably a typo.
- The same framework may sit on both sides of a route when the bounds keep them apart (`KA-STATE-2026-27@5` → `KA-STATE-2026-27@8`). If the bounds overlap, the shared units count on both sides and are never a gap, so graph:check warns (`[route-overlap]`).
- An origin or destination framework with no mapping yet gets a warning (`[no-mapping]`): an unmapped origin makes every goal skill a gap.

The compiler gives every route a prior table (plan §4.3, §6.2), counting only the units inside the bounds.

- **The goals** (`destinationSkills`) are the skills the destination covers at **core or extended** depth. A skill it only introduces isn't a goal: an intro isn't teaching to mastery.
- **The scope** (one `priors` row each) is the goals and all their ancestors.
- **The prior**, first match wins:

| The skill is… | Prior |
|---|---|
| covered by the origin at core or extended depth | **0.75** (0.60 on the catch-up track) |
| covered by the destination at core or extended, and by the origin not at all or only at intro | **0.30** (a gap) |
| anything else: only introduced, or an ancestor neither syllabus names | **0.50** |

An intro counts on neither side: a skill the origin only introduced is not "taught" (it's a gap if the destination teaches it, 0.50 otherwise), and one the destination only introduces is not a goal. These are the learner model's rules (`bridge/src/learner/priors.ts` and `graphAdapter.ts`, which the app runs), so the table in `graph.json` is exactly what the app computes from the same build. `bridge/test/graphRoutePriorParity.test.ts` compares the two, route by route and skill by skill, on the bounded test fixture and on the real graph, and fails on any difference. (Builds up to commit bb7c35b counted intro-only destination skills as goals and gave 0.75 to anything the origin introduced; the app never did.)

In `build/graph.json` a route keeps `origin` and `destination` as plain framework ids, each once and without bounds, so older readers still work. The bounds are in `originScopes` and `destinationScopes` (`{framework, from, to}`, with no `from`/`to` when unbounded), and the units they let in are listed in `originUnits` and `destinationUnits` (`"<framework>/<unit id>"`). Code that works out coverage itself should count only those units; the `priors` table already does.

## Items: items/&lt;file&gt;.yaml

```yaml
file: algebra
items:
  - id: ALG.QUAD.FORMULA.I1      # <skill id>.I<n>
    skill: ALG.QUAD.FORMULA
    kind: solutions              # numeric | expression | mcq | solutions | interval | matrix | worked
    difficulty: 2                # 1 | 2 | 3
    prompt: 'Solve $x^2 - 4x + 1 = 0$ with the quadratic formula.'   # Markdown, maths in $…$
    answer: 'x = 2 \pm \sqrt{3}' # LaTeX, no $; not used by mcq (the correct choice is the answer)
    solution:                    # short worked steps, Markdown
      - '$a = 1$, $b = -4$, $c = 1$'
      - '$x = \frac{4 \pm \sqrt{16 - 4}}{2} = 2 \pm \sqrt{3}$'
    verify: {type: solutions, equation: 'x^2 - 4x + 1 = 0', variable: x, expected_count: 2}
    misconceptions: []           # the MIS ids the item is designed to reveal
    provenance: llm
```

Every skill needs **at least 3 items whose check passes**, and plan §9 asks for 3–5, of mixed difficulty. That's an error on a full skill and a warning on a stub.

### What makes a good item

- **Unambiguous, with one answer.** If two answers would be fair, the question is wrong. Say what form the answer takes ("in degrees", "to 2 decimal places", "in the form ax² + bx + c = 0").
- **Our own words and our own numbers.** No copied or lightly reworded textbook or exam exercises. Realistic Indian contexts are welcome: auto fares, ₹, a Bengaluru metro card, a KSRTC timetable, a borewell, a rangoli.
- **The verify block proves the answer**, independently. It checks the answer against the question (the equation it solves, the function it differentiates), never against a copy of the answer.
- **Mcq distractors are real mistakes.** Each wrong choice should be what a specific misconception produces, and should name it with `misconception:`. A distractor that is also right fails the check.
- **Answers carry no units.** Put the unit in the prompt ("in cm", "in ₹"); `7\text{ cm}` can't be checked, and `7 cm` reads as 7 × c × m.
- **Write \ln for natural logs and \log_{10} for common logs.** NCERT's class 12 book writes log for ln, so a bare `\log` is ambiguous (`[bare-log]`).
- **End an indefinite integral with + C.**
- **Keep manual items under 10% of a file.** Use them only for proofs and explanations no code can check.

### The LaTeX the checker reads

What MathLive and most people type is read correctly:

- `\frac`, `\dfrac`, `\sqrt`, `\sqrt[3]{}`, `^`, `\cdot`, `\times`, and implicit multiplication (`2x`, `a(b+c)`, `xy`);
- `\left( \right)`, `|x|`;
- `\sin x`, `\sin^2 x`, `\sin^{-1} x`, `\cosec x`, and the hyperbolic functions;
- `e^{x}`, `\exp`, `\ln`, `\log_{b}`, `\pi`, `30^\circ`;
- `pmatrix`, `bmatrix` and `vmatrix` (a determinant);
- intervals `[2, 5)` and `(-\infty, 3]`, `\cup`, `\mathbb{R}`, `\setminus`, `\{…\}`;
- `\pm`, which is expanded into both signs;
- `\hat{i}`, `\hat{j}`, `\hat{k}`;
- complex numbers with `i`;
- `\text{DNE}` and `\text{no solution}`;
- `\cosec` and `\operatorname{cosec}` (read as csc), and `\operatorname{cosech}`;
- a number times a matrix, `\frac{1}{10}\begin{pmatrix} 4 & 2 \\ 3 & 4 \end{pmatrix}`, read as the matrix with each entry multiplied;
- `\frac{d}{dt}(…)`, `\frac{d^2}{dt^2}(…)` and `\frac{\partial^2}{\partial t^2}(…)` in verify expressions, worked out before `at` is substituted (also inside `\left. … \right|_{t=2}`).

**A function's argument without brackets** ends where it does in a textbook: at `\cdot`, `\times`, `\div`, `+`, `-`, `=`, a comparison, a comma, a unit vector or another function. Compute Engine on its own reads further, so the checker brackets the argument first. Students' answers from MathLive come this way all the time, because typing `sin x` gives `\sin x` with no brackets:

| Written | Read as | Compute Engine alone |
|---|---|---|
| `\ln 2 \cdot \ln 12`, `\ln2\ln12` | (ln 2)(ln 12) | ln(2 ln 12) |
| `\cos t \cdot 2`, `\cos t \times 2` | 2 cos t | cos 2t |
| `\sin x \div 2` | (sin x)/2 | sin(x/2) |
| `\sin 30^\circ \cdot 2` | 2 sin 30° = 1 | sin 60° |
| `e^{x}\sin x \cdot 2` | 2eˣ sin x | eˣ sin 2x |
| `\sin t\hat{i} + \cos t\hat{j}` | (sin t) î + (cos t) ĵ | sin(t î) + cos(t ĵ) |
| `\cos\theta \cdot (1 + \sin\theta)` | cos θ (1 + sin θ) | cos(θ(1 + sin θ)) |

Juxtaposition stays inside the argument, as in every textbook: `\sin 2x` is sin(2x), `\sin x^2` is sin(x²) and `\sin\pi x` is sin(πx). That rule can't safely be changed, so these stay as Compute Engine reads them. Write them unambiguously:

- `\sin x y` is sin(xy). For (sin x)·y write `y\sin x` or `\sin x \cdot y`.
- `\sin x (1 + x)` is sin(x(1 + x)), `\sin x e^{x}` is sin(x eˣ) and `\sin x \sqrt{2}` is sin(√2 x). Put the factor first (`e^{x}\sin x`, `\sqrt{2}\sin x`) or use `\cdot`.
- In a PDE family, arbitrary functions must be `f` or `g`: `\phi(x)` is φ times x.

A few conventions:

- Variables are single letters or Greek letters. In verify fields, name Greek ones without the backslash: `variable: theta`.
- A letter with a number for subscript is a constant or a variable, never a function: `c_1(x + 1)` is c₁ times (x + 1), and so are `C_{2}(…)`, `a_{10}(…)` and `\theta_1(…)`. `f` and `g` are the exception: `f_1(x)` is a function.
- Each check reads its LaTeX on its own, so a letter means in one item only what that item makes it: `f` can be a PDE's arbitrary function in one item and a class frequency (`6 + 11 + f + 9 + 7 = 50`) in the next. (Until 2026-11-13 the first reading of `f` fixed its meaning for every later item, so a pde family with `f` broke `DATA.REP.FREQUENCY.I3`; it no longer does.)
- Subscripted roots like `x_1 = 2, x_2 = 3` are read as values of x.
- Write the unit step as `u(t - a)` or `u_a(t)` in Laplace items, or `\mathcal{U}(t - a)` anywhere.
- `f(x)` is read as a function call, so don't use function names in answers (`y = …` and `f(x) = …` labels at the start are fine).
- An answer may start with a label: `y =`, `\frac{dy}{dx} =`, `f(x) =`, `A^{-1} =`. It's ignored where a single expression is expected.

### One complete example of each kind

**numeric**: the answer is a number.

```yaml
- id: CMB.COUNT.COMBINATIONS.I1
  skill: CMB.COUNT.COMBINATIONS
  kind: numeric
  difficulty: 1
  prompt: 'A polytechnic picks 2 of its 6 NSS volunteers for a district camp. In how many ways can the pair be chosen?'
  answer: '15'
  solution:
    - 'The order of the two doesn''t matter, so count selections.'
    - '$\binom{6}{2} = \frac{6 \times 5}{2} = 15$'
  verify: {type: evaluate, expression: '\binom{6}{2}'}
  provenance: llm
```

**expression**: the answer is an expression in one or more variables.

```yaml
- id: TRIG.ID.DOUBLE.I1
  skill: TRIG.ID.DOUBLE
  kind: expression
  difficulty: 2
  prompt: 'Write $\cos^4\theta - \sin^4\theta$ as a single trigonometric ratio of $2\theta$.'
  answer: '\cos 2\theta'
  solution:
    - 'Factorise as a difference of squares: $(\cos^2\theta - \sin^2\theta)(\cos^2\theta + \sin^2\theta)$.'
    - 'The second bracket is 1 and the first is $\cos 2\theta$.'
  verify: {type: equivalent, expected: '\cos^4\theta - \sin^4\theta'}
  provenance: llm
```

**mcq**: one correct choice, and distractors that each model a misconception. `verify` is `type: mcq` with the check for the right answer under `check:`. It runs on every choice: the correct one must pass and every distractor must fail.

```yaml
- id: ALG.QUAD.FORMULA.I3
  skill: ALG.QUAD.FORMULA
  kind: mcq
  difficulty: 2
  prompt: 'Which of these solves $x^2 + 6x + 4 = 0$?'
  choices:
    - {latex: 'x = -3 \pm \sqrt{5}', correct: true}
    - {latex: 'x = 3 \pm \sqrt{5}', misconception: MIS.ALG.QUAD.FORMULA.SIGN-B}
    - {latex: 'x = -6 \pm \sqrt{5}', misconception: MIS.ALG.QUAD.FORMULA.HALF-DENOMINATOR}
    - {latex: 'x = -3 \pm \sqrt{13}', misconception: MIS.ALG.QUAD.FORMULA.DISCRIMINANT-SIGN}
  solution:
    - '$a = 1$, $b = 6$, $c = 4$, so $b^2 - 4ac = 20$.'
    - '$x = \frac{-6 \pm \sqrt{20}}{2} = -3 \pm \sqrt{5}$'
  verify:
    type: mcq
    check: {type: solutions, equation: 'x^2 + 6x + 4 = 0', variable: x, expected_count: 2}
  misconceptions: [MIS.ALG.QUAD.FORMULA.SIGN-B, MIS.ALG.QUAD.FORMULA.HALF-DENOMINATOR, MIS.ALG.QUAD.FORMULA.DISCRIMINANT-SIGN]
  provenance: llm
```

**solutions**: the answer lists every solution. Write the list as `x = 2, x = 3`, `x = 2 \text{ or } x = 3`, `x = \pm 3`, `(1, 2), (2, 1)` for a system, or `\text{no solution}`. For a general solution, add `n \in \mathbb{Z}`.

```yaml
- id: TRIG.INV.EQUATIONS.I1
  skill: TRIG.INV.EQUATIONS
  kind: solutions
  difficulty: 2
  prompt: 'Find the general solution of $\tan x = \sqrt{3}$.'
  answer: 'x = n\pi + \frac{\pi}{3}, n \in \mathbb{Z}'
  solution:
    - '$\tan\frac{\pi}{3} = \sqrt{3}$, and $\tan$ repeats every $\pi$.'
    - '$x = n\pi + \frac{\pi}{3}$ for any integer $n$.'
  verify: {type: solutions, equation: '\tan x = \sqrt{3}', variable: x, expected_count: 1}
  provenance: llm
```

**interval**: the answer is a set of real numbers. Write it as intervals, inequalities or set notation.

```yaml
- id: ALG.INEQ.SIGN-CHART.I1
  skill: ALG.INEQ.SIGN-CHART
  kind: interval
  difficulty: 2
  prompt: 'Solve $\dfrac{x - 1}{x + 3} \ge 0$.'
  answer: '(-\infty, -3) \cup [1, \infty)'
  solution:
    - 'Critical points: $x = 1$ (numerator) and $x = -3$ (denominator, never allowed).'
    - 'The sign chart is $+$, $-$, $+$, so the solution is $x < -3$ or $x \ge 1$.'
  verify: {type: interval, variable: x, predicate: '\frac{x - 1}{x + 3} \ge 0'}
  provenance: llm
```

**matrix**: the answer is a matrix or a vector.

```yaml
- id: MAT.INV.INVERSE.I1
  skill: MAT.INV.INVERSE
  kind: matrix
  difficulty: 2
  prompt: 'Find $A^{-1}$ for $A = \begin{pmatrix} 2 & 1 \\ 5 & 3 \end{pmatrix}$.'
  answer: '\begin{pmatrix} 3 & -1 \\ -5 & 2 \end{pmatrix}'
  solution:
    - '$|A| = 6 - 5 = 1$'
    - '$\operatorname{adj} A = \begin{pmatrix} 3 & -1 \\ -5 & 2 \end{pmatrix}$, so $A^{-1} = \frac{1}{|A|}\operatorname{adj} A$.'
  verify: {type: matrix, operation: inverse, of: '\begin{pmatrix} 2 & 1 \\ 5 & 3 \end{pmatrix}'}
  provenance: llm
```

**worked**: a longer problem marked from the working (Claude labels the steps; plan §6.3). The final answer is still checked by code wherever it can be.

```yaml
- id: ODE.CONST.INITIAL-VALUES.I1
  skill: ODE.CONST.INITIAL-VALUES
  kind: worked
  difficulty: 3
  prompt: 'Solve $y'''' - 3y'' + 2y = 0$ with $y(0) = 1$ and $y''(0) = 0$. Show your working.'
  answer: 'y = 2e^{x} - e^{2x}'
  solution:
    - 'Auxiliary equation $m^2 - 3m + 2 = 0$, so $m = 1, 2$.'
    - '$y = C_1 e^{x} + C_2 e^{2x}$'
    - '$y(0) = C_1 + C_2 = 1$ and $y''(0) = C_1 + 2C_2 = 0$, so $C_2 = -1$, $C_1 = 2$.'
  verify:
    type: ode
    equation: 'y'''' - 3y'' + 2y = 0'
    variable: x
    function: y
    initial:
      - {at: '0', value: '1'}
      - {at: '0', derivative: 1, value: '0'}
  provenance: llm
```

(In single quotes, `y''''` is `y''` and `y''` is `y'`.)

## Verify types

Each type checks the answer against the question, independently of the answer. Every example below is checked by `bridge/test/graphReadmeExamples.test.ts`, so they stay correct. `variable` defaults to `x` (`t` for Laplace). Run `npm run graph:check -- --item <id>` to see a check in detail.

### Numbers: exact unless you say otherwise

- An exact answer must match exactly (to 13 significant digits): `\frac{3}{4}`, `2\sqrt{2}`, `\frac{\pi}{6}`, `0.75`, `3 + 4i`.
- A rounded decimal such as `0.333` fails unless the verify block says how it was rounded:
  - `decimals: 3`: the answer is the true value rounded to 3 places;
  - `tolerance: 0.01`: the answer is within 0.01 of the true value.

  `decimals` and `tolerance` work on evaluate, definite_integral, limit, substitute, solutions and matrix.

### evaluate

The answer is the value of `expression`, with `at` substituted. `angle: degrees` means a bare number in the answer is in degrees (`30^\circ` always is).

`expression` may hold definite integrals, nested ones included, with limits that depend on the outer variables: `\int_0^1 \int_{\sqrt{x}}^1 e^{y^3} \, dy \, dx`. The innermost `dy` goes with the innermost `\int`. They're computed by the bridge's own adaptive Gauss–Kronrod quadrature (Compute Engine's numeric integration gets nested integrals with variable limits wrong), so the expected value is numerical and an exact answer such as `\frac{e - 1}{3}` is compared with it to about 6 significant digits. Infinite limits and integrable endpoint singularities (`\frac{1}{\sqrt{x}}` at 0) work.

```yaml
- id: TRIG.RATIO.STANDARD-ANGLES.I1
  skill: TRIG.RATIO.STANDARD-ANGLES
  kind: numeric
  difficulty: 1
  prompt: 'A ramp rises 1 m for every 1 m along the ground. What angle does it make with the ground, in degrees?'
  answer: '45'
  solution: ['$\tan\theta = 1$', '$\theta = 45^\circ$']
  verify: {type: evaluate, expression: '\tan^{-1} 1', angle: degrees}
  provenance: llm
```

**Complex numbers in a given form.** The value alone doesn't say how a complex number is written, so `1 + i` would pass a question that asks for polar form. Add `form:` to `evaluate` (or `equivalent`) and the answer must also be written that way:

| `form` | The answer must be | Rejected although the value is right |
|---|---|---|
| `cartesian` | a + ib: a real number, a real number times i, or one of each | `\frac{1}{2 + i}`, `\sqrt{-49}`, `i^{43}`, `\frac{2 - i}{5}`, `e^{i\pi}` |
| `polar` | r(cos θ + i sin θ) with r > 0 and the same θ in both | `1 + i`, `\sqrt{2}e^{i\pi/4}`, `-2(\cos\frac{\pi}{3} + i\sin\frac{\pi}{3})`, `\cos\theta - i\sin\theta` |
| `exponential` | re^{iθ} (or r\exp(iθ)) with r > 0 | `-2`, `2(\cos\pi + i\sin\pi)`, `-3e^{i\pi/4}` |

With `polar` or `exponential`, `argument_range: '(-\pi, \pi]'` also requires θ to lie in that interval (the principal argument), so `\sqrt{2}(\cos\frac{9\pi}{4} + i\sin\frac{9\pi}{4})` fails. Use `cartesian` on "write in the form a + ib" and "simplify" questions too: without it, typing the question back (`(3 - 2i)(1 + i)`) has the right value and passes.

```yaml
- id: CPX.FORM.POLAR.I1
  skill: CPX.FORM.POLAR
  kind: expression
  difficulty: 2
  prompt: 'Write $-1 + i$ in polar form $r(\cos\theta + i\sin\theta)$, with $-\pi < \theta \le \pi$.'
  answer: '\sqrt{2}\left(\cos\frac{3\pi}{4} + i\sin\frac{3\pi}{4}\right)'
  solution: ['$r = \sqrt{1 + 1} = \sqrt{2}$', 'The point $(-1, 1)$ is in the second quadrant, so $\theta = \pi - \frac{\pi}{4} = \frac{3\pi}{4}$.']
  verify: {type: evaluate, expression: '-1 + i', form: polar, argument_range: '(-\pi, \pi]'}
  provenance: llm
```

### equivalent

The answer is the same expression as `expected`, written differently. Compute Engine first tries to prove the identity. Either way, the two are then compared at random points where both are defined: 8 points, or 4 to spot-check a proof. So equivalent forms all pass (`x^2 + 2x + 1` and `(x+1)^2`). Expressions defined on different domains fail (`2\ln x` against `\ln(x^2)`), unless `domain` restricts the sampling. If `expected` is an equation, the answer must be the same equation up to a constant multiple.

```yaml
- id: FUN.EXPLOG.LAWS.I1
  skill: FUN.EXPLOG.LAWS
  kind: expression
  difficulty: 2
  prompt: 'Simplify $\ln(x^2) - \ln x$ for $x > 0$.'
  answer: '\ln x'
  solution: ['$\ln(x^2) = 2\ln x$ for $x > 0$', '$2\ln x - \ln x = \ln x$']
  verify: {type: equivalent, expected: '\ln(x^2) - \ln x', domain: {x: '(0, \infty)'}}
  provenance: llm
- id: CG.LINE.EQUATION.I1
  skill: CG.LINE.EQUATION
  kind: expression
  difficulty: 1
  prompt: 'Find the equation of the line through $(1, 5)$ with slope $2$.'
  answer: 'y = 2x + 3'
  solution: ['$y - 5 = 2(x - 1)$', '$y = 2x + 3$']
  verify: {type: equivalent, expected: 'y - 5 = 2(x - 1)'}
  provenance: llm
```

### substitute

The answer gives values for the unknowns, and they satisfy every equation. Use `equation:` for one, `equations:` for several, and `variables:` to name the unknowns.

```yaml
- id: ALG.LINSYS.SOLVE-PAIR.I1
  skill: ALG.LINSYS.SOLVE-PAIR
  kind: solutions
  difficulty: 2
  prompt: 'Two adult and three child metro tickets cost ₹190; one adult and two child tickets cost ₹110. Find the price $a$ of an adult ticket and $c$ of a child ticket.'
  answer: 'a = 50, c = 30'
  solution: ['$2a + 3c = 190$ and $a + 2c = 110$', 'Double the second and subtract: $c = 30$, then $a = 50$.']
  verify: {type: substitute, equations: ['2a + 3c = 190', 'a + 2c = 110'], variables: [a, c]}
  provenance: llm
```

### solutions

The answer lists every solution. Each listed solution must satisfy the equation(s), none may repeat, and there must be `expected_count` of them. `domain` restricts where solutions may lie. For one equation in one variable, a root scan also checks that no real solution is missing. It scans `domain` if it's bounded, otherwise [−50, 50]. For a general solution (`n \in \mathbb{Z}`), it checks that every root in [−10, 10] belongs to a listed family. Count each family once.

```yaml
- id: TRIG.INV.EQUATIONS.I2
  skill: TRIG.INV.EQUATIONS
  kind: solutions
  difficulty: 3
  prompt: 'Solve $2\sin^2\theta - \sin\theta - 1 = 0$ for $0 \le \theta < 2\pi$.'
  answer: '\theta = \frac{\pi}{2}, \frac{7\pi}{6}, \frac{11\pi}{6}'
  solution: ['$(2\sin\theta + 1)(\sin\theta - 1) = 0$', '$\sin\theta = 1$ or $\sin\theta = -\frac{1}{2}$']
  verify: {type: solutions, equation: '2\sin^2\theta - \sin\theta - 1 = 0', variable: theta, expected_count: 3, domain: '[0, 2\pi)'}
  provenance: llm
- id: NM.ROOT.NEWTON-RAPHSON.I1
  skill: NM.ROOT.NEWTON-RAPHSON
  kind: numeric
  difficulty: 2
  prompt: 'Use the Newton–Raphson method, starting at $x_0 = 2$, to find the real root of $x^3 - 2x - 5 = 0$ to 4 decimal places.'
  answer: 'x = 2.0946'
  solution: ['$x_{n+1} = x_n - \frac{x_n^3 - 2x_n - 5}{3x_n^2 - 2}$', '$x_1 = 2.1$, $x_2 = 2.0946$, $x_3 = 2.0946$']
  verify: {type: solutions, equation: 'x^3 - 2x - 5 = 0', variable: x, expected_count: 1, decimals: 4}
  provenance: llm
```

### derivative

The answer is a derivative, worked out by Compute Engine (or by central differences when it can't). The source is one of:

- `of` with `order` (default 1), or with `variables: [x, y]` for the mixed partial ∂/∂y(∂/∂x);
- `parametric: {x, y, parameter}`, giving dy/dx in terms of the parameter;
- `implicit` (an equation in x and y), giving dy/dx. It's compared at points on the curve.

```yaml
- id: DIF.RULE.PRODUCT.I1
  skill: DIF.RULE.PRODUCT
  kind: expression
  difficulty: 1
  prompt: 'Differentiate $y = x^2 e^{x}$.'
  answer: '\frac{dy}{dx} = 2x e^{x} + x^2 e^{x}'
  solution: ['$(uv)'' = u''v + uv''$ with $u = x^2$, $v = e^x$']
  verify: {type: derivative, of: 'x^2 e^{x}', variable: x}
  provenance: llm
- id: DIF.FORM.PARAMETRIC.I1
  skill: DIF.FORM.PARAMETRIC
  kind: expression
  difficulty: 2
  prompt: 'Find $\frac{dy}{dx}$ when $x = t^2$ and $y = t^3$.'
  answer: '\frac{3t}{2}'
  solution: ['$\frac{dx}{dt} = 2t$, $\frac{dy}{dt} = 3t^2$', '$\frac{dy}{dx} = \frac{3t^2}{2t} = \frac{3t}{2}$']
  verify: {type: derivative, parametric: {x: 't^2', y: 't^3', parameter: t}, variable: t}
  provenance: llm
- id: DIF.FORM.IMPLICIT.I1
  skill: DIF.FORM.IMPLICIT
  kind: expression
  difficulty: 2
  prompt: 'Find $\frac{dy}{dx}$ if $x^2 + xy + y^2 = 7$.'
  answer: '-\frac{2x + y}{x + 2y}'
  solution: ['$2x + y + xy'' + 2yy'' = 0$', '$y''(x + 2y) = -(2x + y)$']
  verify: {type: derivative, implicit: 'x^2 + xy + y^2 = 7', variable: x}
  provenance: llm
- id: PD.DERIV.HIGHER.I1
  skill: PD.DERIV.HIGHER
  kind: expression
  difficulty: 2
  prompt: 'If $u = x^3 y^2$, find $\frac{\partial^2 u}{\partial y \, \partial x}$.'
  answer: '6x^2 y'
  solution: ['$u_x = 3x^2y^2$', '$u_{xy} = 6x^2y$']
  verify: {type: derivative, of: 'x^3 y^2', variables: [x, y]}
  provenance: llm
```

### antiderivative

The derivative of the answer is the integrand. Any constant of integration is fine.

```yaml
- id: INT.METHOD.PARTS.I1
  skill: INT.METHOD.PARTS
  kind: expression
  difficulty: 2
  prompt: 'Find $\int x e^{x}\,dx$.'
  answer: '(x - 1)e^{x} + C'
  solution: ['$u = x$, $dv = e^x dx$', '$x e^x - \int e^x dx = (x - 1)e^x + C$']
  verify: {type: antiderivative, integrand: 'x e^{x}', variable: x}
  provenance: llm
```

### definite_integral

The answer is ∫ from `lower` to `upper` of `integrand`, computed by adaptive Simpson quadrature. The limits may be `\infty` or `-\infty`. An integrand undefined inside the interval is reported, never silently integrated.

```yaml
- id: INT.DEF.EVALUATE.I1
  skill: INT.DEF.EVALUATE
  kind: numeric
  difficulty: 2
  prompt: 'Evaluate $\int_0^{\pi/2} \sin^2 x\,dx$.'
  answer: '\frac{\pi}{4}'
  solution: ['$\sin^2 x = \frac{1 - \cos 2x}{2}$', '$\left[\frac{x}{2} - \frac{\sin 2x}{4}\right]_0^{\pi/2} = \frac{\pi}{4}$']
  verify: {type: definite_integral, integrand: '\sin^2 x', variable: x, lower: '0', upper: '\frac{\pi}{2}'}
  provenance: llm
```

### limit

The answer is the limit. It's found numerically by evaluating ever closer to `to` from both sides, or from one with `side: left` or `side: right`. The answer may be a number, `\infty`, `-\infty` or `\text{DNE}`. Add `sequence: true` for a sequence as n → ∞.

A 0/0 form that approaches its limit linearly, such as (eˣ − 1 − x)/x² = ½ + x/6 + …, settles slowly from each side. When the two sides agree to 4 digits but not 6, the check averages them, f(a + h) and f(a − h), which cancels the linear term, and takes the limit from that average. A jump, however small, still has no limit. A one-sided limit (`side: left` or `right`) of such a form is found only to about 6 digits, so give it `tolerance: 1e-5`.

```yaml
- id: LIM.EVAL.TRIG.I1
  skill: LIM.EVAL.TRIG
  kind: numeric
  difficulty: 2
  prompt: 'Find $\lim_{x \to 0} \frac{\sin 5x}{\sin 2x}$.'
  answer: '\frac{5}{2}'
  solution: ['Write it as $\frac{\sin 5x}{5x} \cdot \frac{2x}{\sin 2x} \cdot \frac{5}{2}$.']
  verify: {type: limit, expression: '\frac{\sin 5x}{\sin 2x}', variable: x, to: '0'}
  provenance: llm
- id: LIM.EVAL.INFINITY.I1
  skill: LIM.EVAL.INFINITY
  kind: numeric
  difficulty: 1
  prompt: 'Find $\lim_{x \to \infty} \frac{3x^2 - x}{5x^2 + 2}$.'
  answer: '\frac{3}{5}'
  solution: ['Divide top and bottom by $x^2$.']
  verify: {type: limit, expression: '\frac{3x^2 - x}{5x^2 + 2}', variable: x, to: '\infty'}
  provenance: llm
- id: LIM.IDEA.INTUITIVE.I1
  skill: LIM.IDEA.INTUITIVE
  kind: numeric
  difficulty: 1
  prompt: 'Does $\lim_{x \to 0} \frac{|x|}{x}$ exist? Write its value or DNE.'
  answer: '\text{DNE}'
  solution: ['From the right it is $1$, from the left $-1$.']
  verify: {type: limit, expression: '\frac{|x|}{x}', variable: x, to: '0'}
  provenance: llm
```

### matrix

A matrix or vector computation, checked with mathjs. Set `operation` to one of:

| Operation | Fields | The answer is… |
|---|---|---|
| `det` | `of` | the determinant |
| `inverse` | `of` | A⁻¹, checked by A·answer = I; `\text{does not exist}` for a singular A |
| `transpose` | `of` | Aᵀ |
| `adjoint` | `of` | the adjugate (adj A) |
| `power` | `of`, `exponent` | Aⁿ |
| `rank` | `of` | the rank |
| `eigenvalues` | `of` | the list `\lambda = 2, 5` (a repeated value may be listed once) |
| `eigenvector` | `of`, optional `eigenvalue` | v with Av = λv |
| `characteristic_polynomial` | `of` | det(λI − A), or det(A − λI) |
| `solve` | `of`, `rhs`, optional `variables` | x with Ax = b, written `x = 1, y = 2` or as a column |
| `product` / `sum` | `operands` | the product (in order) or sum |
| `dot` / `cross` | `operands` (two vectors) | the dot or cross product |
| `value` | `expected` | that matrix |

Entries may contain variables. The check is then repeated at random values of them.

```yaml
- id: MAT.DET.ORDER-3.I1
  skill: MAT.DET.ORDER-3
  kind: numeric
  difficulty: 2
  prompt: 'Evaluate $\begin{vmatrix} 1 & 2 & 3 \\ 0 & 1 & 4 \\ 5 & 6 & 0 \end{vmatrix}$.'
  answer: '1'
  solution: ['Expand along the first row: $1(0 - 24) - 2(0 - 20) + 3(0 - 5) = 1$']
  verify: {type: matrix, operation: det, of: '\begin{pmatrix} 1 & 2 & 3 \\ 0 & 1 & 4 \\ 5 & 6 & 0 \end{pmatrix}'}
  provenance: llm
- id: LA.EIGEN.VALUES-VECTORS.I1
  skill: LA.EIGEN.VALUES-VECTORS
  kind: solutions
  difficulty: 2
  prompt: 'Find the eigenvalues of $\begin{pmatrix} 4 & 1 \\ 2 & 3 \end{pmatrix}$.'
  answer: '\lambda = 2, 5'
  solution: ['$\lambda^2 - 7\lambda + 10 = 0$', '$(\lambda - 2)(\lambda - 5) = 0$']
  verify: {type: matrix, operation: eigenvalues, of: '\begin{pmatrix} 4 & 1 \\ 2 & 3 \end{pmatrix}'}
  provenance: llm
- id: MAT.INV.CRAMER.I1
  skill: MAT.INV.CRAMER
  kind: solutions
  difficulty: 2
  prompt: 'Use Cramer''s rule to solve $2x + y = 5$, $x - y = 1$.'
  answer: 'x = 2, y = 1'
  solution: ['$\Delta = -3$, $\Delta_x = -6$, $\Delta_y = -3$', '$x = 2$, $y = 1$']
  verify: {type: matrix, operation: solve, of: '\begin{pmatrix} 2 & 1 \\ 1 & -1 \end{pmatrix}', rhs: '\begin{pmatrix} 5 \\ 1 \end{pmatrix}', variables: [x, y]}
  provenance: llm
- id: VEC.PRODUCT.CROSS.I1
  skill: VEC.PRODUCT.CROSS
  kind: matrix
  difficulty: 2
  prompt: 'Find $\vec a \times \vec b$ for $\vec a = 2\hat i - \hat j + 3\hat k$ and $\vec b = \hat i + 4\hat j - 2\hat k$.'
  answer: '-10\hat{i} + 7\hat{j} + 9\hat{k}'
  solution: ['Expand the determinant with rows $\hat i\ \hat j\ \hat k$, $2\ {-1}\ 3$, $1\ 4\ {-2}$.']
  verify: {type: matrix, operation: cross, operands: ['2\hat{i} - \hat{j} + 3\hat{k}', '\hat{i} + 4\hat{j} - 2\hat{k}']}
  provenance: llm
```

### interval

The answer is a set of real numbers. At sample points, including every endpoint, both sides of every boundary and each excluded point, a point lies in the answer exactly when `predicate` holds. With `defined_for`, it's exactly when that expression is defined, so the answer is its domain.

Double and triple roots are boundaries too: (x − 2)²(x + 1) > 0 leaves out x = 2, though the sign is the same on both sides of it, so `(-1, \infty)` fails and `(-1, 2) \cup (2, \infty)` passes. A point just beside such a root, where the predicate is within rounding of 0, proves nothing either way, so it's skipped. Points further out are tested instead.

```yaml
- id: FUN.REL.DOMAIN-RANGE.I1
  skill: FUN.REL.DOMAIN-RANGE
  kind: interval
  difficulty: 1
  prompt: 'Find the domain of $f(x) = \sqrt{4 - x^2}$.'
  answer: '[-2, 2]'
  solution: ['Need $4 - x^2 \ge 0$, so $-2 \le x \le 2$.']
  verify: {type: interval, variable: x, defined_for: '\sqrt{4 - x^2}'}
  provenance: llm
- id: FUN.REL.DOMAIN-RANGE.I2
  skill: FUN.REL.DOMAIN-RANGE
  kind: interval
  difficulty: 1
  prompt: 'Find the domain of $g(x) = \frac{1}{x^2 - 9}$.'
  answer: '\mathbb{R} \setminus \{-3, 3\}'
  solution: ['The denominator is zero at $x = \pm 3$.']
  verify: {type: interval, variable: x, defined_for: '\frac{1}{x^2 - 9}'}
  provenance: llm
```

### ode

The answer y(x) satisfies the ODE at sample points, and each `initial` condition (`derivative` defaults to 0). Write derivatives as `y'`, `y''` or `\frac{dy}{dx}`, `\frac{d^2y}{dx^2}`.

- Without initial conditions, `constants:` must say how many arbitrary constants the answer has: 2 for the general solution of a second-order ODE, 0 for "show this is a solution".
- An implicit answer (an equation in x and y, like `x^2y + 3x + 2y^2 = C`) is checked for a first-order ODE written as `y' = …`.

```yaml
- id: ODE.CONST.CF-REAL.I1
  skill: ODE.CONST.CF-REAL
  kind: expression
  difficulty: 2
  prompt: 'Find the general solution of $y'''' - 5y'' + 6y = 0$.'
  answer: 'y = C_1 e^{2x} + C_2 e^{3x}'
  solution: ['$m^2 - 5m + 6 = 0$ gives $m = 2, 3$.']
  verify: {type: ode, equation: 'y'''' - 5y'' + 6y = 0', constants: 2}
  provenance: llm
- id: ODE.EXACT.TEST-SOLVE.I1
  skill: ODE.EXACT.TEST-SOLVE
  kind: expression
  difficulty: 3
  prompt: 'Solve $(2xy + 3)\,dx + (x^2 + 4y)\,dy = 0$.'
  answer: 'x^2 y + 3x + 2y^2 = C'
  solution: ['$\frac{\partial M}{\partial y} = 2x = \frac{\partial N}{\partial x}$, so it is exact.', '$\int M\,dx = x^2y + 3x$; add the terms of $\int N\,dy$ free of $x$: $2y^2$.']
  verify: {type: ode, equation: 'y'' = -\frac{2xy + 3}{x^2 + 4y}', constants: 1}
  provenance: llm
```

### laplace and inverse_laplace

- `laplace`: the answer F(s) is the Laplace transform of `of`, a function of t.
- `inverse_laplace`: the answer f(t) has `of`, a function of s, as its transform.

Both are checked by computing ∫₀^∞ e^{−st} f(t) dt numerically at several values of s. When the transform exists only for s > a (f grows like e^{at}), set `converges_for: 'a'`. Write the unit step as `u(t - a)` or `u_a(t)`. A Dirac delta can't be integrated numerically, so check impulse items with `equivalent` or `manual`.

```yaml
- id: LAP.BASIC.TABLE.I1
  skill: LAP.BASIC.TABLE
  kind: expression
  difficulty: 1
  prompt: 'Find $\mathcal{L}\{e^{3t}\}$.'
  answer: '\frac{1}{s - 3}'
  solution: ['$\int_0^\infty e^{-(s-3)t}\,dt = \frac{1}{s - 3}$ for $s > 3$']
  verify: {type: laplace, of: 'e^{3t}', converges_for: '3'}
  provenance: llm
- id: LAP.SPECIAL.UNIT-STEP.I1
  skill: LAP.SPECIAL.UNIT-STEP
  kind: expression
  difficulty: 2
  prompt: 'Find $\mathcal{L}\{(t - 2)\,u(t - 2)\}$.'
  answer: '\frac{e^{-2s}}{s^2}'
  solution: ['Second shifting theorem with $f(t) = t$: $e^{-2s}\,\mathcal{L}\{t\}$']
  verify: {type: laplace, of: '(t - 2)\,u(t - 2)'}
  provenance: llm
- id: LAP.INVERSE.PARTIAL-FRACTIONS.I1
  skill: LAP.INVERSE.PARTIAL-FRACTIONS
  kind: expression
  difficulty: 2
  prompt: 'Find $\mathcal{L}^{-1}\left\{\frac{1}{(s - 1)(s - 2)}\right\}$.'
  answer: 'e^{2t} - e^{t}'
  solution: ['$\frac{1}{(s-1)(s-2)} = \frac{1}{s-2} - \frac{1}{s-1}$']
  verify: {type: inverse_laplace, of: '\frac{1}{(s - 1)(s - 2)}', converges_for: '2'}
  provenance: llm
```

### taylor

The answer is the Taylor polynomial of `of` about `at`, up to and including degree `order`. A trailing `+ \cdots` is ignored. For two variables, give `variables: [x, y]` and `at: ['0', '0']`.

```yaml
- id: SER.EXPAND.MACLAURIN.I1
  skill: SER.EXPAND.MACLAURIN
  kind: expression
  difficulty: 2
  prompt: 'Expand $\ln(1 + x)$ in a Maclaurin series up to the term in $x^3$.'
  answer: 'x - \frac{x^2}{2} + \frac{x^3}{3}'
  solution: ['$f(0) = 0$, $f''(0) = 1$, $f''''(0) = -1$, $f''''''(0) = 2$']
  verify: {type: taylor, of: '\ln(1 + x)', variable: x, at: '0', order: 3}
  provenance: llm
```

### pde

A partial differential equation, checked by substitution at sample points, in one of two directions:

- **`equation`**: the answer is a solution of it. Its partial derivatives are worked out and substituted into the PDE, and every condition is checked along its line or curve.
  - `variables` lists the independent variables in order (`[x, t]`); `function` is the unknown (default `u`).
  - Each condition is `{at: {x: '0'}, value: '0'}` for u(0, t) = 0, with `derivative: t` for u_t(x, 0) = …, and `at` may follow a curve: `{at: {y: '2x'}, value: '0'}` is "z = 0 on y = 2x". The value may use the other variables (`'5\sin 3x'`).
  - The answer may be `u = …` (or `u(x, t) = …`), or, for a first-order PDE, an implicit relation such as `z - x = x - y`.
  - A general solution may use the arbitrary functions `f` and `g` (`u = f(x - 2t)`). They're replaced by three different test functions in turn.
  - `constants` is how many arbitrary constants the answer may have (default 0). Constants of the PDE itself, like `c` in `u_{tt} = c^2 u_{xx}`, don't count.
- **`family`**: the answer is the PDE you get by eliminating the family's arbitrary constants (`parameters`, by default every letter that isn't a variable) or arbitrary functions (`f`, `g`). Every member of the family must satisfy the answer. The answer must contain a derivative and none of the constants, and it must not hold for every surface (`0 = 0`). `order: 2` also requires a second-order answer. `function` defaults to `z`.

Write derivatives as `u_x`, `u_{xx}`, `u_{xt}` or `\frac{\partial^2 u}{\partial x^2}`. A family with an arbitrary `f` is safe beside items that use `f` as a number (see "The LaTeX the checker reads"). With variables `[x, y]`, `p`, `q`, `r`, `s` and `t` mean z_x, z_y, z_xx, z_xy and z_yy (the textbook notation). Name arbitrary functions `f` and `g`: other letters are read as variables, so `\phi(x)` is φ times x. `domain` restricts the sampling, as for `equivalent`.

```yaml
- id: PDE.SEP.CLASSICAL.I1
  skill: PDE.SEP.CLASSICAL
  kind: expression
  difficulty: 2
  prompt: 'Solve $u_t = 9u_{xx}$ for $0 < x < \pi$, $t > 0$, with $u(0, t) = u(\pi, t) = 0$ and $u(x, 0) = 2\sin 2x$.'
  answer: 'u = 2e^{-36t}\sin 2x'
  solution: ['The modes are $\sin nx\,e^{-9n^2t}$, and the start uses only $n = 2$, with coefficient 2.']
  verify:
    type: pde
    equation: 'u_t = 9u_{xx}'
    variables: [x, t]
    conditions:
      - {at: {x: '0'}, value: '0'}
      - {at: {x: '\pi'}, value: '0'}
      - {at: {t: '0'}, value: '2\sin 2x'}
  provenance: llm
- id: PDE.SEP.CLASSICAL.I2
  skill: PDE.SEP.CLASSICAL
  kind: expression
  difficulty: 2
  prompt: 'A string fixed at both ends satisfies $u_{tt} = 4u_{xx}$. It starts from rest in the shape $u(x, 0) = \sin 3x$. Find $u(x, t)$.'
  answer: 'u = \sin 3x \cos 6t'
  solution: ['Each mode $\sin nx$ oscillates as $\cos 2nt$ or $\sin 2nt$; starting from rest leaves only $\cos 6t$.']
  verify:
    type: pde
    equation: 'u_{tt} = 4u_{xx}'
    variables: [x, t]
    conditions:
      - {at: {t: '0'}, value: '\sin 3x'}
      - {at: {t: '0'}, derivative: t, value: '0'}
  provenance: llm
- id: PDE.FORM.CONSTANTS.I1
  skill: PDE.FORM.CONSTANTS
  kind: expression
  difficulty: 2
  prompt: 'Form the partial differential equation by eliminating $a$ and $b$ from $z = ax + by + a^2 + b^2$ ($p = z_x$, $q = z_y$).'
  answer: 'z = px + qy + p^2 + q^2'
  solution: ['$p = a$ and $q = b$.', 'Substitute back: $z = px + qy + p^2 + q^2$.']
  verify: {type: pde, family: 'z = ax + by + a^2 + b^2', parameters: [a, b]}
  provenance: llm
- id: PDE.FORM.FUNCTIONS.I1
  skill: PDE.FORM.FUNCTIONS
  kind: expression
  difficulty: 2
  prompt: 'Form the partial differential equation by eliminating the arbitrary function $f$ from $z = f(x^2 - y^2)$.'
  answer: 'yp + xq = 0'
  solution: ['$p = 2xf''(x^2 - y^2)$ and $q = -2yf''(x^2 - y^2)$.', 'So $yp = -xq$.']
  verify: {type: pde, family: 'z = f(x^2 - y^2)'}
  provenance: llm
```

### mcq

`{type: mcq, check: {…any other type…}}`. There must be exactly one `correct: true` choice. The check must pass on it and fail on every other choice. See the mcq example above.

A conceptual mcq whose choices are words ("Which of these is a function?") can't be checked by code. Give it `verify: {type: manual, reason: conceptual}`. It still needs exactly one correct choice, and it counts as a manual item.

### manual

`{type: manual, reason: …}` for what no code can check: proofs, explanations, sketches. Manual items are counted, flagged `needsReview` in the build for faculty, and don't count towards a skill's 3 passing items. Keep them under 10% of each file.

```yaml
- id: NUM.REAL.IRRATIONAL.I1
  skill: NUM.REAL.IRRATIONAL
  kind: worked
  difficulty: 3
  prompt: 'Prove that $\sqrt{2}$ is irrational.'
  solution: ['Suppose $\sqrt{2} = \frac{p}{q}$ in lowest terms.', 'Then $p^2 = 2q^2$, so $p$ is even; then $q$ is even too, a contradiction.']
  verify: {type: manual, reason: proof}
  provenance: llm
```

## What graph:check reports

**Errors** (graph:build refuses to write):

| Code | Meaning |
|---|---|
| `yaml-syntax`, `yaml-escape` | the file isn't valid YAML, or LaTeX lost its backslashes inside double quotes |
| `missing-field`, `wrong-type`, `bad-value`, `out-of-range`, `missing-id`, `not-a-mapping` | a field is missing, has the wrong type or isn't one of its allowed values (did-you-mean suggestions included) |
| `bad-id`, `duplicate-id`, `file-name-mismatch`, `pass-mismatch` | an id breaks the format above or is used twice; `file:` or `pass:` doesn't match the file |
| `dangling-reference`, `self-reference` | a cluster, strand, prerequisite, relates_to, misconception, framework, mapped skill or key term doesn't exist |
| `no-glossary`, `glossary-unreadable` | a skill has key_terms, but the graph folder has no `glossary/maths-terms.yaml`, or it can't be read (a warning when no skill has key_terms) |
| `duplicate-edge`, `cycle`, `too-many-prerequisites` | the same edge twice in one pass; a cycle of prerequisites; more than 4 essential prerequisites |
| `item-check-failed` | the CAS proved the answer wrong (or an mcq distractor right); the message says where |
| `item-check-invalid` | the item can't be checked: unreadable LaTeX, or a verify block that doesn't fit the question |
| `kind-mismatch` (mcq), `mcq-correct-count`, `duplicate-choice`, `choices-on-non-mcq`, `unbalanced-dollars` | mcq structure; `$` signs that don't pair up in a prompt |
| `too-few-items` (full skills) | fewer than 3 items whose check passes |
| `unreachable-destination` | a route's skills sit on a cycle |

**Warnings**:

| Code | Meaning |
|---|---|
| `unknown-field` | a misspelt or unsupported field (it's ignored) |
| `duplicate-key-term` | a skill lists the same key term twice (kept once) |
| `redundant-edge` | implied by a longer path; dropped from the build |
| `orphan`, `later-grade-prerequisite`, `relates-and-requires`, `route-starts-high` | probably a missing or backwards edge |
| `too-few-items` (stubs), `gateway-stub` | unfinished skills |
| `distractor-without-misconception`, `misconception-not-listed`, `few-choices`, `many-choices`, `correct-choice-misconception`, `answer-not-correct-choice` | mcq quality |
| `too-many-manual-items`, `bare-log`, `no-constant`, `duplicate-prompt`, `kind-mismatch`, `slow-item`, `latex-dollars` | item quality |
| `no-frameworks`, `no-mapping`, `level-mismatch`, `long-title`, `duplicate-coverage`, `ignored-file`, `empty-file`, `unexpected-file-name` | frameworks, mappings and files |
| `empty-bound`, `route-overlap` | a route's class bound contains none of the framework's units; origin and destination share units |

## The build: build/

`npm run graph:build` writes three files. They depend only on the source: no timestamps, sorted records. So a rebuild of the same source is byte-for-byte the same, and the test can tell when `build/` is stale.

- **`graph.json`** is what the bridge loads: one compact JSON object, `formatVersion` 1.
  - `contentHash` (`sha256:…`) is computed over everything else in the file.
  - `counts`, `strands`, and `clusters`, each cluster with a summary: its skills, stub count, grade range, gateway skills, item count, and the other clusters its skills require. Placement tests the clusters first (plan §6.2).
  - `skills`, each with its `keyTerms` (glossary ids, `[]` when none), and `edges` after merging and transitive reduction, each with `strength`, `weight`, `conf`, `passes` and `rationales`.
  - `relatesTo`, `frameworks` and `units` (the mappings).
  - `routes`, each with its goals (`destinationSkills`) and its prior table: one row per skill in scope (the goals and their ancestors), with the prior and the origin and destination depths. `originScopes`/`destinationScopes` hold the class or semester bounds and `originUnits`/`destinationUnits` the units inside them (see "Routes").
  - `items`, with their verify blocks, so Phase 3 grading can run the same checks on students' answers; manual items have `needsReview: true`.
- **`nodes.jsonl`** and **`relationships.jsonl`** hold the whole graph, one record per line, in the record shape of the [Learning Commons Knowledge Graph](https://docs.learningcommons.org/knowledge-graph/) JSONL export (CZI, CC BY 4.0). See its [local files](https://docs.learningcommons.org/knowledge-graph/using-knowledge-graph/local-files) and [common relationship properties](https://docs.learningcommons.org/knowledge-graph/schema-reference/common-relationship-properties) pages. That way the two graphs can be loaded side by side:
  - a node is `{"type":"node","identifier","labels","properties"}`;
  - a relationship is `{"type":"relationship","identifier","label","properties":{relationshipType, sourceEntity, sourceEntityKey, sourceEntityValue, targetEntity, targetEntityKey, targetEntityValue, …},"source_identifier","source_labels","target_identifier","target_labels"}`.

  The labels are our own entities:
  - **nodes**: `Strand`, `Cluster`, `Skill`, `Misconception`, `Framework`, `CurriculumUnit`, `Route` and `Item`;
  - **relationships**: `hasChild` (strand → cluster → skill, framework → unit), `requires` (skill → prerequisite, with strength, weight, conf and passes), `relatesTo`, `covers` (unit → skill, with depth and order), `assesses` (item → skill), `targets` (item → misconception), `hinders` (misconception → skill), and `hasOrigin` / `hasDestination` (route → framework).

  `hasChild` and `relatesTo` mean what they mean in Learning Commons. Identifiers are our readable ids, not UUIDs, so diffs of the build stay reviewable.

## Statistics for the report: graphCli stats

`docs/graph/graph-v1-statistics.md` (the course report's figures on the graph) is written by code, so its numbers can be made again from the graph at any time. There's no npm script for it (`bridge/package.json` belongs to the bridge team), so build the graph code privately and run it from `bridge/`:

```bash
npx tsc -p tsconfig.graph.json --outDir .build-graph
node .build-graph/src/graph/graphCli.js stats --out docs/graph/graph-v1-statistics.md                    # the report
node .build-graph/src/graph/graphCli.js stats --out docs/graph/graph-v1-statistics.md --date 2026-11-13  # with "built on" in it
```

- **It describes the graph as graph:check sees it**: the same loader, validator and compiled build. It refuses a graph with errors, and a stale `graph/build/` (run graph:build first, or pass `--allow-stale`, and the report then says it describes `graph/src/` as compiled now).
- **The same inputs give the same bytes.** There's no date in the report unless you pass `--date`.
- `--out` is taken from the repository root (the folder holding `graph/`), whatever folder you run it from. The title's version comes from the file name (`graph-v1.1-statistics.md` gives "v1.1"), or `--label`.
- **Every claim about the graph is computed or checked.** A sentence such as "no edge runs backwards" or "every conf 0.5 edge is one pass in three" appears only while it holds. Edges added after pass c are counted apart from the ones pass c voted against.
- **Two inputs record events, not the graph**, in `docs/graph/data/` (or `--data <folder>`):
  - `pass-c-ballot.json`: the 236 disputed edges pass c was asked about, with the pass that proposed each, its strength, file and candidate set, and the calls the judges flagged as debatable. Pass c's yes votes are `src/edges-pass-c/`; a ballot edge with no pass c proposal is a no vote. A test checks that every pass c proposal is on the ballot.
  - `gold-v1.json`: the faculty review's gold sample as data, the same as `faculty-review-key.md` row for row (a test checks that). The report's section on the sample reads it, so the sample stays as drawn while reviewers mark it. If the edges have changed since the draw, the report says so.
- **The faculty sample is redrawn only with `--faculty-sample`.** That rewrites `docs/graph/faculty-review-sample.md`, `faculty-review-key.md` and `data/gold-v1.json` from the graph as it is now. The draw is deterministic: within each cell, edges are taken in the order of sha256(`gold-v1|<skill>|<prerequisite>`), and the form's rows in the order of sha256(`gold-v1|form|<skill>|<prerequisite>`). The same graph gives the same sample, row for row. Don't redraw a sample reviewers are already marking: their answers belong to the old rows.

## For reviewers

- Start with `npm run graph:check -- --summary`, then look at each file's errors.
- **Edges**: review gateway skills and conf 0.5 edges first. In `build/relationships.jsonl`, grep for `"conf":0.5`. The rationale is beside each edge.
- **Items**: `npm run graph:check -- --item <id>` shows what the CAS checked and how each mcq choice fared. Manual items have `needsReview` in `build/graph.json`.
- Set `reviewed_by` on a skill once you've checked it, and `provenance: expert` if you rewrote it.
