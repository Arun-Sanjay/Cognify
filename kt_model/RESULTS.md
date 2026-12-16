# Cognify benchmark results

All runs used the branch’s original synthetic dataset. Each model scored the same 292,939 predictions from 5,000 held-out students. Full-coverage accuracy uses a probability threshold of 0.5. The last column retains the 80% of predictions with the lowest binary entropy.

| Model | Accuracy | ROC-AUC | Brier | ECE | Accuracy at 80% coverage |
|---|---:|---:|---:|---:|---:|
| BKT | 74.65% | 0.7940 | 0.1653 | 0.0108 | 79.69% |
| SAKT (three-seed mean) | 78.03% | 0.8293 | 0.1507 | 0.0161 | 83.48% |
| DKT (replay) | 78.54% | 0.8360 | 0.1479 | 0.0158 | 83.99% |
| AKT (replay) | 79.41% | 0.8449 | 0.1432 | 0.0134 | 84.96% |
| AKT with history features and item bias | 79.44% | 0.8456 | 0.1427 | 0.0067 | 85.04% |
| AKT blend | 79.51% | 0.8467 | 0.1422 | 0.0077 | 85.14% |

SAKT used a width of 128 and trained for up to 15 epochs at seeds 42, 43 and 44. Test accuracy varied by 0.029 percentage points in sample standard deviation. BKT used train-only constrained maximum likelihood. The DKT and original AKT results are checkpoint replays.

## AKT optimization

The five-epoch run with warmup, an item bias and causal history features reached 79.81% validation accuracy. The matching fine-tuning trial selected its initial checkpoint. The independently trained candidate reduced test calibration error from 0.0134 to 0.0067. A positive temperature fitted on validation reduced it further to 0.0052.

Validation selected a blend of 25% original AKT and 75% retrained AKT. The blend reached 79.51% full-coverage accuracy. The gain was 0.102 percentage points with a 95% paired student bootstrap interval of +0.034 to +0.172 percentage points. This interval conditions on the evaluated AKT checkpoints. The 80% full-coverage target remains open. The repository includes the broader multi-seed validation sweep runner. This pass used the two measured AKT configurations and the blend.

## Simulator and prerequisite pilot

A seed-42 simulator replay reproduced both tracked CSVs after newline normalization. The simulator-state oracle had 82.23% expected accuracy on the same targets. It uses simulator probabilities that trained models cannot see.

The prerequisite pilot held seed and training settings fixed. These are validation results.

| Attention graph | Accuracy | ROC-AUC |
|---|---:|---:|
| No prerequisite edges | 79.81% | 0.8466 |
| Actual prerequisite edges | 79.81% | 0.8466 |
| Shuffled prerequisite edges | 79.81% | 0.8466 |

The graph prior needs more seeds and an evaluation with the simulator’s prerequisite effects disabled before drawing a conclusion.

## Misconception graph

The graph indexes the five synthetic subjects, 24 concepts, 288 items and 48 misconception hypotheses. It also indexes all 697 Operating Systems questions across 11 topics and preserves existing traps and distractor feedback as authoring evidence. Four authored OS misconceptions have explicit response patterns and remediation links. The backend exposes these through a labeled local preview. Independent review and learner outcome evaluation are pending.

## Cross-model ensemble follow-up

Nine prediction streams included four AKT checkpoints, three SAKT seeds, DKT and BKT. Two additional AKT runs trained for five epochs each. The ensemble fits used five validation folds grouped by student. Each combiner was refitted on the 3,000 validation students before test scoring. This follow-up reused the existing synthetic test set.

| Method | Validation accuracy | Test accuracy | F1 | ROC-AUC | Brier | ECE | Log loss |
|---|---:|---:|---:|---:|---:|---:|---:|
| Equal mean | 79.8236% | 79.51% | .8552 | .8483 | .1421 | .0179 | .4412 |
| Weighted mean | 80.0108% | 79.68% | .8565 | .8494 | .1412 | .0115 | .4389 |
| Logistic stacking | 80.0102% | 79.72% | .8553 | .8496 | .1409 | .0028 | .4383 |

The validation selection rule favored the weighted mean by one correct prediction over stacking. It gained 0.164 percentage points over the two-AKT blend on test (paired 95% student bootstrap interval +0.110 to +0.218 percentage points). Stacking had the highest observed test accuracy and lowest calibration error. Both remained below 80% full-coverage test accuracy.
