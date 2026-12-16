# Cognify knowledge tracing benchmark

The benchmark fixes the split at 17,000 training, 3,000 validation and 5,000 test students. It predicts each answer after the first from the target question and previously observed interactions. All models score the same 292,939 test targets. Each run saves data and code hashes, ordered student IDs, metrics, configuration and gzip-compressed prediction rows.

## Train and compare

From `kt_model`:

```bash
python -m pip install -r requirements.txt
python src/benchmark.py bkt --run runs/bkt
python src/benchmark.py dkt --checkpoint models/dkt_baseline_best.pt --run runs/dkt-replay
python src/benchmark.py akt --checkpoint models/akt_flagship_best.pt --run runs/akt-replay
for seed in 42 43 44; do
    python src/benchmark.py sakt --seed "$seed" --run "runs/sakt-128-seed$seed"
done
python src/benchmark.py akt --epochs 5 --batch-size 96 --lr .0007 --warmup \
  --item-bias --history-features --validation-only --run runs/akt-features
python src/benchmark.py akt --checkpoint runs/akt-features/best.pt --batch-size 96 \
  --item-bias --history-features --run runs/akt-selected
python src/blend.py runs/akt-replay runs/akt-selected --run runs/akt-blend
python src/compare.py runs/bkt runs/dkt-replay runs/sakt-128-seed42 runs/akt-replay runs/akt-blend \
  --baseline runs/akt-replay --candidate runs/akt-blend
```

`--device cpu` forces CPU execution. Pass `--plot filename.png` to the comparison command after installing matplotlib to export the risk–coverage plot. Each output run directory must be new. BKT fits a four-parameter no-forgetting model per concept through constrained maximum likelihood with five starting points. SAKT embeds question–response pairs and attends to the strictly prior interactions.

`python src/tune_akt.py --output runs/akt-sweep` runs the staged validation-only search and saves the selected configuration plus a trial CSV. Use that configuration with `benchmark.py` for evaluation. `--initialize models/akt_flagship_best.pt` starts a fine-tuning run from the original AKT checkpoint. Compare `--prerequisites none`, `--prerequisites real` and `--prerequisites shuffled` on the same split to ablate prerequisite-aware attention.

## Research and the misconception explorer

Run `python src/generate_synthetic.py --output-dir runs/oracle-42 --oracle` for an isolated seed-42 replay and an expected-accuracy summary from the simulator's pre-draw probabilities. Add `--disable-prerequisites` with a fresh output directory to produce a simulation for the prerequisite ablation. Point the benchmark at that directory with `--data`. The oracle estimate uses hidden simulator state, which the benchmark does not load.

From the repository root, build the review explorer with `python backend/scripts/build_misconception_graph.py --output kt_model/runs/graph`. Open `explorer.html` to follow concept, question and feedback links. The export includes answer feedback for content authors. The OS quiz supplies initial authoring hints. Synthetic misconception nodes are authored hypotheses because the interactions contain binary responses. Four authored OS misconceptions support a local preview via `MISCONCEPTION_PREVIEW=true` in the backend. Only entries marked reviewed can drive regular quiz feedback. Preview mappings cover multiple-choice distractors, multiple-select omissions and a specific numerical error.

The first learner study should compare targeted contrast questions with the current picker on a held-out same-concept assessment. Exact wrong-option mappings make it possible to measure error recurrence alongside accuracy. An independently reviewed content sample and live learner outcomes are still pending.

## Verification

Run `PYTHONPATH=src python -m pytest tests` from `kt_model`. Run `python backend/scripts/test_misconception_graph.py` from the root. Backend quiz integration tests live in `backend/tests/test_quiz.py`.

## Cross-model ensembles

After the benchmark commands above, run two additional feature-based AKT seeds and compare nine prediction streams.

```bash
for seed in 43 44; do
    python src/benchmark.py akt --seed "$seed" --epochs 5 --batch-size 96 --lr .0007 \
      --warmup --item-bias --history-features --run "runs/akt-features-$seed"
done
python src/ensemble.py runs/akt-replay runs/akt-selected runs/akt-features-43 runs/akt-features-44 \
  runs/dkt-replay runs/bkt runs/sakt-128-seed42 runs/sakt-128-seed43 runs/sakt-128-seed44 \
  --baseline runs/akt-blend --output runs/ensemble
```

The runner compares an equal probability mean, nonnegative weights that sum to one and minimize log loss, and logistic regression on clipped logits. Each validation student belongs to one of five folds. The combiner learns on four folds and predicts the fifth. The runner ranks methods by pooled out-of-fold accuracy at 0.5, using log loss to resolve ties, then fits on all validation students for the test comparison. Base checkpoint selection also used validation, so the fold scores describe combiner selection only. The summary includes model order, fitted coefficients and a paired student bootstrap against the two-AKT blend.
