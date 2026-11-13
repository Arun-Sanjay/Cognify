# Board-switch sources (graph v1.1)

Research for the route-aware board-switch graph (plan §4.2), compiled 2026-11-13. Each notes file follows the same shape as the top-level `../DTE-C25.md`: who issues it, the documents read (URL, date, pages), topic lists in our own words with page references, what it means for the graph, and what could not be verified. Nothing here is copied syllabus or textbook text (plan §4.5).

| File | What it is |
|---|---|
| `CBSE-2026-27.md` | CBSE maths classes 9–12 in 2026-27: the new NCF-SE class 9 (*Ganita Manjari*) and its optional Advanced Level, the unchanged class 10, classes 11–12, and what is announced for 2027-28 |
| `KSEAB-2026-27.md` | Karnataka SSLC (classes 9–10) and I/II PUC. In 2026-27 these are NCERT's 2022 books, so KSEAB ≈ NCERT 2022 |
| `CISCE-2026-27.md` | ICSE classes 9–10 (ICSE 2027 and 2028 syllabi) and ISC classes 11–12 (ISC 2027 and 2028), read from mirrors because cisce.org blocks automated fetches |
| `deltas.md` | **The analysis.** For four switches, topic by topic: what the destination assumes that the origin never taught or taught lightly, with depths, page refs and the route prior; notation differences; corrections to plan §4.2; how to use it as a test fixture |
| `frameworks-proposal.yaml` | Eight framework entries in `src/frameworks.yaml` format, checked with the real loader (0 problems), for a later step to merge |
| `routes-proposal.yaml` | Six board-switch and two catch-up routes in `src/routes.yaml` shape, with a proposed `FRAMEWORK@classes` bound the loader needs before these priors come out right |

Catch-up (v1.2) research is in `../catch-up/`: `scope.md` (the classes 5–8 clusters, Indian base rates and misconceptions, with licences), `CBSE-MID-2026-27.md` (*Ganita Prakash* 6–8 and the older NCERT 7–8 books) and `KA-STATE-2026-27.md` (Karnataka classes 5–8).
