"""Select a weighted average of two probability streams on validation."""
import argparse
import csv
import gzip
import json
from pathlib import Path

import numpy as np

from compare import predictions
from metrics import scores, selective


def aligned(base, candidate, phase):
    first = predictions(base, phase)
    second = predictions(candidate, phase)
    if first.keys() != second.keys() or any(first[key][0] != second[key][0] for key in first):
        raise ValueError("Prediction targets or labels do not align")
    labels, base_probability, candidate_probability = np.array(
        [(label, probability, second[key][1]) for key, (label, probability) in first.items()]
    ).T
    return list(first), labels.astype(int), base_probability, candidate_probability


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--run", type=Path, required=True)
    args = parser.parse_args()
    _, label, base, candidate = aligned(args.baseline, args.candidate, "val")
    ranking = [(weight, scores(label, (1 - weight) * base + weight * candidate))
               for weight in (0., .25, .5, .75, 1.)]
    weight, validation = max(ranking, key=lambda trial: (trial[1]["accuracy"], -trial[1]["log_loss"]))
    keys, label, base, candidate = aligned(args.baseline, args.candidate, "test")
    probability = (1 - weight) * base + weight * candidate
    result = {"candidate_weight": weight, "baseline": args.baseline.name, "candidate": args.candidate.name,
              "validation_trials": ranking, "val": validation, "test": scores(label, probability),
              "selective": selective(label, probability)}
    args.run.mkdir(parents=True, exist_ok=False)
    with gzip.open(args.run / "test.csv.gz", "wt", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(("uid", "t", "label", "probability"))
        writer.writerows((uid, t, truth, pred) for (uid, t), truth, pred in zip(keys, label, probability))
    (args.run / "metrics.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({"candidate_weight": weight, "test": result["test"]}, indent=2))


if __name__ == "__main__":
    main()
