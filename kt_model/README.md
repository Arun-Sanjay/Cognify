# Cognify knowledge tracing

Two things live here: the research benchmark on a synthetic 24-concept dataset (most of this page), and [the model inside the Mac app](#the-model-inside-the-mac-app), trained on Cognify's own maths graph. All of it uses simulated students.

| Folder | What's in it |
|---|---|
| `src/` | Dataset generator, trainers, benchmark, ensembles, plots, the app export |
| `src/models/` | BKT, DKT, SAKT and AKT |
| `data/synthetic/` | The benchmark dataset |
| `models/` | Trained checkpoints, and `cognify-maths-akt.json`, the app's model |
| `results/` | Metrics, presentation plots, flowcharts and the methodology PDF |
| `misconceptions/` | 48 candidate misconceptions for the 24 benchmark concepts |
| `runs/` | Output of every command below (not committed) |

The methodology PDF and the system flowchart describe the earlier web version of Cognify, which is on the `web-app` branch.

# The benchmark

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

The review explorer now runs on the Mac app's maths graph: `cd bridge && npm run graph:explorer`. The original, over the web app's Operating Systems quiz, is on `feat/kt-benchmarks-misconceptions` (`backend/scripts/build_misconception_graph.py`); the rest of this paragraph describes that version. The export includes answer feedback for content authors. The OS quiz supplies initial authoring hints. Synthetic misconception nodes are authored hypotheses because the interactions contain binary responses. Four authored OS misconceptions support a local preview via `MISCONCEPTION_PREVIEW=true` in the backend. Only entries marked reviewed can drive regular quiz feedback. Preview mappings cover multiple-choice distractors, multiple-select omissions and a specific numerical error.

The first learner study should compare targeted contrast questions with the current picker on a held-out same-concept assessment. Exact wrong-option mappings make it possible to measure error recurrence alongside accuracy. An independently reviewed content sample and live learner outcomes are still pending.

## Verification

Run `PYTHONPATH=src python -m pytest tests` from `kt_model`. The app's copy of the model is tested in `bridge/test/knowledgeTracing.test.ts`, and the misconception rules in `bridge/test/misconceptionPatterns.test.ts`.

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

# The model inside the Mac app

The benchmark models know 288 made-up questions, so they can't say anything about a real skill. The app's model is the same AKT with Sanath's best settings (item bias, history features, warmup), trained on students simulated on `graph/build/graph.json`.

```bash
# 1. Simulate students on the maths graph. Also scores the same test answers with the app's learner model.
cd bridge && npx tsc -p . --outDir .build-kt
node .build-kt/src/learner/simulator/knowledgeTracingDataCli.js --out ../kt_model/runs/cognify-maths
rm -r .build-kt && cd ../kt_model

# 2. Train (about a minute on an M-series Mac; use --device cuda or cpu elsewhere)
D=runs/cognify-maths
PYTORCH_ENABLE_MPS_FALLBACK=1 python src/benchmark.py akt --data $D/data --width 64 --batch-size 96 --lr .0015 \
  --warmup --item-bias --history-features --epochs 14 --device mps --run $D/akt

# 3. Export the weights the bridge reads
python src/export_app_model.py $D/akt --data $D/data --learner-model $D/learner-model --output models/cognify-maths-akt.json
```

Results on 222,863 answers from 3,000 held-out simulated students:

| Model | Accuracy | ROC-AUC | Brier | ECE | Accuracy at 80% coverage |
|---|---:|---:|---:|---:|---:|
| The app's learner model | 68.16% | 0.7438 | 0.2090 | 0.0761 | 71.21% |
| BKT fitted to this data | 70.62% | 0.7571 | 0.1977 | 0.0125 | 74.26% |
| AKT (shipped) | 71.30% | 0.7736 | 0.1922 | 0.0118 | 75.42% |

AKT's accuracy gain is 3.1 points over the learner model (95% paired student bootstrap 2.9 to 3.3) and 0.7 over BKT (0.5 to 0.9). An earlier run with prerequisite attention gave the same ROC-AUC as one without it (0.773 for both), so it's left out.

**What these numbers don't show.** BKT and AKT were fitted to this simulator and the learner model wasn't, so the comparison favours them. Only real answers can say which model is better for students:

```bash
node <bridge build>/src/evaluation/evaluationCli.js learner-model evidence.jsonl --knowledge-tracing kt_model/models/cognify-maths-akt.json
```

**How the app uses it.** The bridge runs the forward pass in TypeScript (`bridge/src/knowledgeTracing/`), and a test holds it to PyTorch's output. A skill's panel on the Map shows the forecast as a "Second opinion", or says it's too close to call when the prediction is among the least certain fifth. Certainty is measured by entropy, which did better at 80% coverage than MC-dropout variance for AKT (84.96% against 83.49% on the benchmark). The forecast never changes placement, mastery or what comes next.

**When to retrain.** After the graph gains skills or questions: the model has no forecast for anything it wasn't trained on, and skills on no route are left out. If the architecture changes, rewrite the parity fixture with `--parity-fixture`.
