# Data formats and the analysis plan

How the pilot's marks and Cognify's evidence log are recorded, how the results are computed, and the commands that write them as Markdown for the report. The code is `bridge/src/evaluation/`; its statistics are checked against scipy and scikit-learn in `bridge/test/evaluation*.test.ts`.

## 1. Files, and where they live

Keep all of these in one pilot folder **outside this repository** (ethics.md, "Data handling"), never committed to git:

| File | Holds | Identifies people? |
|---|---|---|
| `key-sheet` (paper, or an encrypted file) | name ↔ participant code, contact, consent status, sequence, form order | **Yes.** Only you have it; destroyed when the report is accepted |
| `allocation-<track>.csv` | the random sequence for each code (`evaluationCli allocate`) | No |
| `marks.csv` | one row per participant per topic (section 2) | No: codes only |
| `fidelity-log.csv` | one row per session (pilot-protocol.md, section 9) | No |
| `evidence.jsonl` | Cognify's learner-model evidence export (section 4) | No: codes only |
| `pilot-results.md`, `model-results.md` | the generated results | No |

## 2. The marks sheet (`marks.csv`)

One row per participant per topic, so a participant who completed both sessions has two rows. Make it in any spreadsheet and save as CSV (UTF-8, comma-separated; semicolon- or tab-separated also work).

```csv
participant_id,track,topic,condition,period,pre,post,delayed,max_score
P01,lateral-entry,partial-fractions,cognify,1,4,12,11,16
P01,lateral-entry,integration-by-parts,usual,2,4,8,7,16
P02,lateral-entry,partial-fractions,usual,1,6,10,9,16
P02,lateral-entry,integration-by-parts,cognify,2,0,10,,16
```

| Column | Meaning | Rules |
|---|---|---|
| `participant_id` | The pseudonymous code from the key sheet | Required. No spaces and no `@`: a name or an email address is refused |
| `track` | `lateral-entry`, `board-switch` or `catch-up` (any label works, but keep it consistent) | Required. Both of a participant's rows have the same track |
| `topic` | A short label for the topic, the same spelling every time | Required. A participant's two rows have different topics |
| `condition` | `cognify` or `usual` | Required. One of each per participant |
| `period` | `1` for the first session, `2` for the second | Required. One of each per participant |
| `pre`, `post` | Marks on the pre-test and the post-test | Required. Numbers from 0 to `max_score`; half marks allowed (`7.5`) |
| `delayed` | Marks on the delayed post-test | Leave empty if the participant missed it |
| `max_score` | The marks available on this topic's test | Required, positive. Parallel forms of one topic share one maximum |

Column names are matched loosely: `Participant ID`, `participantId` and `participant_id` all work, as do `pre_test`, `post_test`, `delayed_post`, `max` and `out_of`.

**What the tool checks**, each reported with its line number so you can fix the sheet in one pass:
- every required value is present, numbers are numbers, and marks are within 0…max;
- a participant has at most two rows, one per condition, on different topics, in periods 1 and 2, in one track;
- (warnings) a participant with only one row; a track with more than two topics (usually a typo in a topic name); a topic marked out of two different totals.

A sheet with errors produces no results (exit code 1). Warnings are printed and repeated in the report's notes.

## 3. Running the pilot analysis

The commands run from a bridge build. The usual one (`npm run build`, in `bridge/`) puts them in `bridge/dist`; if the app is using that build, a private one works the same:

```bash
cd bridge
npx tsc -p . --outDir .build-evaluation        # a private build, leaves dist/ alone
node .build-evaluation/src/evaluation/evaluationCli.js pilot [pilot folder]/marks.csv --out [pilot folder]/pilot-results.md
node .build-evaluation/src/evaluation/evaluationCli.js power --pairs 10,20,30
node .build-evaluation/src/evaluation/evaluationCli.js allocate --count 24 --track lateral-entry --seed [seed]
rm -rf .build-evaluation                       # when done
```

Without `--out`, the Markdown goes to the terminal. The results section has: who took part; scores by condition; the paired comparison (with the pre-test balance check, the post-test, the primary gain and both normalized gains); the delayed test; the order and topic checks; a section per track when there is more than one; and notes on method. Paste it into the report's "Pilot results" section as it is, and write the interpretation around it.

## 4. The learner model's evidence export

Cognify's learner model (plan §6.2, Phase 3) logs one evidence record per graded answer. For this analysis it exports them as JSON Lines (one JSON object per line), a JSON array, or CSV with the same field names:

```json
{"studentId":"P07","time":"2027-01-14T10:31:05Z","skillId":"CALC.INT.PARTS","itemId":"calc-int-parts-03","phase":"tutor","c":1,"pPredBefore":0.62}
```

| Field | Meaning |
|---|---|
| `studentId` | The participant code (also accepted: `student_id`, `student`) |
| `time` | When the answer was graded, ISO 8601 with a time zone |
| `skillId` | The graph skill the item assesses (also: `nodeId`) |
| `itemId` | The item, if any |
| `phase` | `diagnostic`, `tutor`, `review`, `probe` or `held-out` (plan §6.2) |
| `c` | The graded probability the answer is correct: 1 right, 0 wrong. "I don't know" is 0. Also accepted: `outcome` with `correct`, `wrong` or `dont_know` |
| `pPredBefore` | **The model's probability that this answer would be correct**, made before it was graded, with the item's guess and slip folded in. Not the probability the skill is mastered: an answer can only confirm or refute a prediction about itself |

An answer counts as right when `c ≥ 0.5`. Records with no `pPredBefore` are counted and left out; unreadable records are skipped and listed.

```bash
node .build-evaluation/src/evaluation/evaluationCli.js learner-model [pilot folder]/evidence.jsonl --out [pilot folder]/model-results.md
# add --knowledge-tracing kt_model/models/cognify-maths-akt.json to score the knowledge tracing model on the same answers
# --resamples 2000 and --seed 20261113 are the defaults; the report states both
```

It reports:
- **Placement validity:** on the held-out question of each placement test, the AUROC of `pPredBefore` (with DeLong and student-bootstrap intervals), log loss and Brier score.
- **Next-answer prediction:** on every other answer, AUROC, log loss, Brier score and expected calibration error for the learner model and for the **global-average baseline**, the difference between them with intervals, and a reliability table.
- The same scores by phase.

The baseline predicts, before each answer, the share of all earlier answers (by anyone, in time order) that were right, smoothed towards ½. Like `pPredBefore`, it only uses the past. The report also gives, for scale, the log loss of always predicting the overall rate known in hindsight.

## 5. The analysis plan

Agree this with your guide before the first session, and report any change from it as a change.

**Scale.** Every score becomes a percentage of its test's maximum, so the two topics can be compared.

**Primary outcome.** The gain from pre-test to post-test, in percentage points, on each topic.

**Primary analysis.** For each participant with both conditions, *d* = (gain with Cognify) − (gain the usual way). Report:
- the mean of *d* with its 95% confidence interval (paired t);
- **Cohen's dz** = mean(*d*) / SD(*d*), with an exact 95% CI from the noncentral t distribution, and the small-sample (Hedges) corrected value;
- the paired t test's p-value, two-sided, α = 0.05;
- the **Wilcoxon signed-rank test** on *d* as a check that doesn't assume normal differences: exact p for up to 50 non-zero pairs (ties included), zero differences dropped (Wilcoxon's method), with the matched-pairs rank-biserial correlation.

**Crossover checks** (Hills & Armitage 1979), on the primary outcome:
- the **period-adjusted effect**: half the difference, between the two sequences, of each participant's period 1 − period 2 difference. It doesn't depend on the sequences being the same size or on the periods being equally easy. If it differs a lot from the plain mean of *d*, say so and report both.
- the **period effect**, which with fixed topic order also contains the topic difference;
- a **carryover check** comparing each participant's two-topic total between the sequences. It has little power, so treat it as a flag to discuss, never as a reason to switch analyses (Freeman 1989).
- per track, a **topic check**, which is the same comparison as the period effect when everyone did the topics in the same order (the report says so).

**Secondary outcomes,** with the same paired analysis: the post-test alone; Hake's normalized gain g and Marx & Cummings's normalized change c; the delayed test, the gain from pre-test to the delayed test, and the change from post-test to the delayed test. Per condition, Hake's class-average gain ⟨g⟩ = (⟨post⟩ − ⟨pre⟩)/(100 − ⟨pre⟩) and the mean of the participants' own g, which is undefined for anyone with full marks on the pre-test (they are left out of that mean, and counted).

**Why the gain in points and not Hake's g as the primary outcome:** g is undefined at a perfect pre-test, unstable near one, and biased towards students who start high (Nissen et al. 2018). It is reported for comparison with physics-education studies.

**Per track:** the primary and delayed comparisons and ⟨g⟩ for each track, marked descriptive when fewer than 10 participants have both conditions.

**Missing data:** participants are analysed as allocated. Anyone missing one condition is in the per-condition table but not the paired comparison; anyone missing a delayed test is left out of the delayed comparison only. No imputation. Report every exclusion and why.

**Multiplicity:** only the primary analysis is confirmatory. The secondary p-values are unadjusted and described as exploratory.

**Interpretation:** quote the confidence intervals first. "No significant difference" from a pilot of this size is not evidence of no effect: say what size of effect the interval rules out.

## 6. Methods, and how the code was checked

| Statistic | Method | Reference | Checked against |
|---|---|---|---|
| Normalized gain | g = (post − pre)/(max − pre); class ⟨g⟩ from the averages | Hake 1998 | hand calculation |
| Normalized change | c: g for a gain, (post − pre)/pre for a loss | Marx & Cummings 2007 | hand calculation |
| Paired t, two-sample t (pooled and Welch) | Student's t from the regularized incomplete beta | | scipy `ttest_rel`, `ttest_ind` |
| Cohen's dz CI | Inverts the noncentral t (Lenth's AS 243 series) | Steiger & Fouladi 1997; Cumming & Finch 2001 | scipy `nct.cdf` + `brentq` |
| Hedges's correction | J(ν) = Γ(ν/2)/(√(ν/2) Γ((ν−1)/2)) | Hedges 1981 | the 1 − 3/(4ν − 1) approximation |
| Wilcoxon signed-rank | Exact distribution over doubled midranks (≤ 50 pairs); else normal with tie and continuity corrections | Wilcoxon 1945 | scipy `wilcoxon` (exact and approximate); brute-force enumeration with ties |
| Crossover | Period differences between sequences | Hills & Armitage 1979; Freeman 1989 | hand calculation; simulation with a known effect |
| Power | Noncentral t, two-sided | as G*Power's matched-pairs test (Faul et al. 2007) | scipy `nct` + `brentq` |
| AUROC | Mann–Whitney with midranks (ties count ½) | | scikit-learn `roc_auc_score` |
| AUROC CI and comparison | DeLong's variance with Sun & Xu's midrank algorithm; a seeded percentile bootstrap over students | DeLong et al. 1988; Sun & Xu 2014 | a direct O(m·n) Python implementation |
| Log loss, Brier score | Mean cross-entropy in nats (p clipped to [1e-15, 1 − 1e-15]); mean squared error | Brier 1950 | scikit-learn `log_loss`, `brier_score_loss` |
| Calibration | Equal-width bins, ECE = Σ (nᵦ/N)·|observed − predicted|, Wilson intervals per bin | Naeini et al. 2015; Wilson 1927 | scikit-learn `calibration_curve`; scipy `binomtest` |

References:
- Brier, G. W. (1950). Verification of forecasts expressed in terms of probability. *Monthly Weather Review*, 78(1), 1–3.
- Cumming, G., & Finch, S. (2001). A primer on the understanding, use, and calculation of confidence intervals that are based on central and noncentral distributions. *Educational and Psychological Measurement*, 61(4), 532–574.
- DeLong, E. R., DeLong, D. M., & Clarke-Pearson, D. L. (1988). Comparing the areas under two or more correlated receiver operating characteristic curves: a nonparametric approach. *Biometrics*, 44(3), 837–845.
- Faul, F., Erdfelder, E., Lang, A.-G., & Buchner, A. (2007). G*Power 3. *Behavior Research Methods*, 39(2), 175–191.
- Freeman, P. R. (1989). The performance of the two-stage analysis of two-treatment, two-period crossover trials. *Statistics in Medicine*, 8(12), 1421–1432.
- Hake, R. R. (1998). Interactive-engagement versus traditional methods: a six-thousand-student survey of mechanics test data for introductory physics courses. *American Journal of Physics*, 66(1), 64–74.
- Hedges, L. V. (1981). Distribution theory for Glass's estimator of effect size and related estimators. *Journal of Educational Statistics*, 6(2), 107–128.
- Hills, M., & Armitage, P. (1979). The two-period cross-over clinical trial. *British Journal of Clinical Pharmacology*, 8(1), 7–20.
- Lenth, R. V. (1989). Algorithm AS 243: cumulative distribution function of the non-central t distribution. *Applied Statistics*, 38(1), 185–189.
- Marx, J. D., & Cummings, K. (2007). Normalized change. *American Journal of Physics*, 75(1), 87–91.
- Naeini, M. P., Cooper, G., & Hauskrecht, M. (2015). Obtaining well calibrated probabilities using Bayesian binning. *AAAI*.
- Nissen, J. M., Talbot, R. M., Nasim Thompson, A., & Van Dusen, B. (2018). Comparison of normalized gain and Cohen's d for analyzing gains on concept inventories. *Physical Review Physics Education Research*, 14, 010115.
- Steiger, J. H., & Fouladi, R. T. (1997). Noncentrality interval estimation and the evaluation of statistical models. In *What If There Were No Significance Tests?* (pp. 221–257). Erlbaum.
- Sun, X., & Xu, W. (2014). Fast implementation of DeLong's algorithm for comparing the areas under correlated receiver operating characteristic curves. *IEEE Signal Processing Letters*, 21(11), 1389–1393.
- Wilcoxon, F. (1945). Individual comparisons by ranking methods. *Biometrics Bulletin*, 1(6), 80–83.
- Wilson, E. B. (1927). Probable inference, the law of succession, and statistical inference. *Journal of the American Statistical Association*, 22(158), 209–212.

*(These citations are from memory: check each against the paper before it goes in the report.)*
