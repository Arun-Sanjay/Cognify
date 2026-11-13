# Evaluation (plan §10)

Everything needed to run Cognify's pilot and write it up. These are working drafts to go through with your guide. Text in `[square brackets]` is yours to fill in.

| File | What it is | Who uses it |
|---|---|---|
| [pilot-protocol.md](pilot-protocol.md) | The study design: a within-subject crossover, topics, randomisation, timing, supervision, what "the usual way" means, fidelity | You and your guide; the basis of the ethics application |
| [tests-guide.md](tests-guide.md) | How a faculty member writes the parallel pre-, post- and delayed tests, with a worked blueprint | The faculty member writing the tests |
| [data-and-analysis.md](data-and-analysis.md) | The marks-sheet CSV, the learner model's evidence export, the analysis plan, and the commands that turn them into results | You, after marking |
| [ethics.md](ethics.md) | An outline for the college ethics application, data handling, and the DPDP note | You, for the ethics committee |
| [consent-and-assent.md](consent-and-assent.md) | Information sheet, adult consent, parent consent and child assent, in English with draft Kannada and Hindi translations | Participants and parents |
| [report-template.md](report-template.md) | The course report's skeleton, with placeholders for the simulation and pilot results | You, at the end |

**The order things happen in:** agree the design with your guide (protocol) → apply for ethics approval early (ethics, consent) → ask a faculty member for the tests (tests guide) → allocate with a recorded seed (`evaluationCli allocate`) → run the sessions → mark blind → `evaluationCli pilot` → paste the results into the report.

**Where pilot data lives:** never in this repository. Marks, the key sheet and consent forms stay in a pilot folder outside the repo (see ethics.md, "Data handling"). The repo holds only these templates and the analysis code (`bridge/src/evaluation/`).
