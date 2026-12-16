"""Compare completed runs and bootstrap a paired accuracy difference."""
import argparse
import csv
import gzip
import json
from collections import Counter
from pathlib import Path

import numpy as np


def predictions(path, phase="test"):
    with gzip.open(path / f"{phase}.csv.gz", "rt", newline="") as stream:
        return {(row["uid"], int(row["t"])): (int(row["label"]), float(row["probability"]))
                for row in csv.DictReader(stream)}


def bootstrap(baselines, candidates):
    student_delta, student_count = Counter(), Counter()
    for baseline, candidate in zip(baselines, candidates, strict=True):
        base, tuned = predictions(baseline), predictions(candidate)
        if base.keys() != tuned.keys():
            raise ValueError("Prediction targets do not align")
        for key, (label, probability) in base.items():
            if tuned[key][0] != label:
                raise ValueError(f"Labels differ at {key}")
            student_delta[key[0]] += int((tuned[key][1] >= .5) == label) - int((probability >= .5) == label)
            student_count[key[0]] += 1
    differences = np.array([student_delta[uid] for uid in student_count])
    counts = np.array(list(student_count.values()))
    rng = np.random.default_rng(42)
    draws = []
    for _ in range(2000):
        indices = rng.integers(0, len(counts), size=len(counts))
        draws.append(differences[indices].sum() / counts[indices].sum())
    return float(differences.sum() / counts.sum()), np.quantile(draws, [.025, .975]).tolist()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", nargs="+", type=Path)
    parser.add_argument("--baseline", nargs="+", type=Path)
    parser.add_argument("--candidate", nargs="+", type=Path)
    parser.add_argument("--plot", type=Path, help="Save a risk–coverage plot (requires matplotlib)")
    args = parser.parse_args()
    if args.plot:
        from matplotlib import pyplot
        figure, axes = pyplot.subplots(figsize=(7.5, 4.5), layout="constrained")
        for path in args.runs:
            result = json.loads((path / "metrics.json").read_text())
            coverage = [.7, .8, .9, 1.]
            risk = [100 * (1 - result["selective"][str(value)]["accuracy"]) for value in coverage]
            axes.plot([100 * value for value in coverage], risk, marker="o", label=path.name)
        axes.set(xlabel="Predictions retained (%)", ylabel="Error among retained predictions (%)",
                 title="Cognify risk–coverage on 5,000 held-out students", xticks=[70, 80, 90, 100])
        axes.grid(alpha=.25)
        axes.legend()
        figure.savefig(args.plot, dpi=180)
    print("Run | Accuracy | AUC | F1 | Brier | ECE | 80% coverage accuracy")
    print("--- | ---: | ---: | ---: | ---: | ---: | ---:")
    for path in args.runs:
        result = json.loads((path / "metrics.json").read_text())
        values = [result["test"][key] for key in ("accuracy", "auc", "f1", "brier", "ece")]
        values.append(result["selective"]["0.8"]["accuracy"])
        print(path.name, "|", " | ".join(f"{value:.4f}" for value in values))
    if args.baseline or args.candidate:
        if not args.baseline or not args.candidate or len(args.baseline) != len(args.candidate):
            parser.error("Provide the same number of baseline and candidate runs")
        gain, (lower, upper) = bootstrap(args.baseline, args.candidate)
        print(f"\nPaired accuracy change: {100 * gain:+.3f} pp (95% CI {100 * lower:+.3f} to {100 * upper:+.3f} pp)")


if __name__ == "__main__":
    main()
