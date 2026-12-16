"""Run the AKT validation sweep and write the configuration selected on validation."""
import argparse
import csv
import itertools
import json
import subprocess
import sys
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--epochs", type=int, default=15)
    parser.add_argument("--batch-size", type=int, default=128)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    benchmark = Path(__file__).with_name("benchmark.py")
    trials = {}

    def run(config, seed=42):
        key = (seed, *config)
        if key in trials:
            return trials[key]
        rate, dropout, decay, width, warmup, item, history = config
        directory = args.output / f"lr{rate}-d{dropout}-wd{decay}-w{width}-warm{int(warmup)}-item{int(item)}-hist{int(history)}-seed{seed}"
        command = [sys.executable, str(benchmark), "akt", "--validation-only",
                   "--run", str(directory), "--seed", str(seed), "--epochs", str(args.epochs),
                   "--batch-size", str(args.batch_size), "--lr", str(rate), "--dropout", str(dropout),
                   "--weight-decay", str(decay), "--width", str(width)]
        command.extend(option for option, enabled in (
            ("--warmup", warmup), ("--item-bias", item), ("--history-features", history)) if enabled)
        metrics = directory / "metrics.json"
        if not metrics.exists():
            subprocess.run(command, check=True)
        trials[key] = json.loads(metrics.read_text())["val"]
        return trials[key]

    def rank(config, seeds=(42,)):
        metrics = [run(config, seed) for seed in seeds]
        return (sum(row["accuracy"] for row in metrics) / len(metrics),
                -sum(row["log_loss"] for row in metrics) / len(metrics))

    screen = [(*params, 128, False, False, False) for params in itertools.product(
        (.0003, .0007, .001), (.1, .2), (.0001, .001))]
    finalists = sorted(screen, key=rank, reverse=True)[:2]
    capacity = [(*config[:3], width, warmup, False, False) for config in finalists
                for width, warmup in itertools.product((64, 128), (False, True))]
    candidates = sorted(capacity, key=rank, reverse=True)[:2]
    seeds = (42, 43, 44)
    best = max(candidates, key=lambda config: rank(config, seeds))
    ablations = [(*best[:5], item, history) for item, history in itertools.product((False, True), repeat=2)]
    chosen = max(ablations, key=lambda config: rank(config, seeds))
    fields = ("lr", "dropout", "weight_decay", "width", "warmup", "item_bias", "history_features")
    (args.output / "selected.json").write_text(json.dumps(dict(zip(fields, chosen)), indent=2))
    with (args.output / "validation_trials.csv").open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(("seed", *fields, "accuracy", "auc", "log_loss"))
        for key, metrics in trials.items():
            writer.writerow((*key, metrics["accuracy"], metrics["auc"], metrics["log_loss"]))


if __name__ == "__main__":
    main()
