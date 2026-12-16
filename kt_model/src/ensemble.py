"""Compare probability averaging and logistic stacking on aligned KT runs."""
import argparse
import csv
import gzip
import json
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit, logit
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold

from compare import bootstrap
from metrics import scores, selective


def load(paths, phase):
    keys = None
    columns = []
    for path in paths:
        records = {}
        with gzip.open(path / f"{phase}.csv.gz", "rt", newline="") as stream:
            for row in csv.DictReader(stream):
                key = (row["uid"], int(row["t"]))
                if key in records:
                    raise ValueError(f"Duplicate target {key} in {path}")
                records[key] = (int(row["label"]), float(row["probability"]))
        if keys is None:
            keys = list(records)
            truth = np.array([records[key][0] for key in keys])
        elif len(records) != len(keys) or any(
            key not in records or records[key][0] != label for key, label in zip(keys, truth)
        ):
            raise ValueError(f"Mismatched {phase} targets in {path}")
        columns.append([records[key][1] for key in keys])
    matrix = np.column_stack(columns)
    if not np.all((matrix >= 0) & (matrix <= 1)):
        raise ValueError("Probabilities must be finite and in [0, 1]")
    return keys, truth, matrix


def fit(method, x, y):
    if method == "stack":
        model = LogisticRegression(max_iter=500, tol=1e-8)
        model.fit(logit(np.clip(x, 1e-6, 1 - 1e-6)), y)
        return {"coefficients": model.coef_[0].tolist(), "intercept": float(model.intercept_[0])}
    weights = np.full(x.shape[1], 1 / x.shape[1])
    if method == "weighted":
        def objective(w):
            p = np.clip(x @ w, 1e-10, 1 - 1e-10)
            loss = -np.mean(y * np.log(p) + (1 - y) * np.log1p(-p))
            gradient = x.T @ ((p - y) / (p * (1 - p))) / len(y)
            return loss, gradient

        result = minimize(objective, weights, jac=True, method="SLSQP",
                          bounds=[(0, 1)] * len(weights), options={"ftol": 1e-11},
                          constraints={"type": "eq", "fun": lambda w: w.sum() - 1})
        if not result.success:
            raise RuntimeError(result.message)
        weights = result.x
    return {"weights": weights.tolist()}


def predict(params, x):
    if "weights" in params:
        return np.clip(x @ params["weights"], 0, 1)
    return expit(logit(np.clip(x, 1e-6, 1 - 1e-6)) @ params["coefficients"] + params["intercept"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", type=Path, nargs="+")
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    keys, y, x = load(args.runs, "val")
    students = [key[0] for key in keys]
    methods = ("mean", "weighted", "stack")
    crossfit = {method: np.empty(len(y)) for method in methods}
    for train, hold in GroupKFold(n_splits=5).split(x, y, students):
        for method in methods:
            params = fit(method, x[train], y[train])
            crossfit[method][hold] = predict(params, x[hold])
    validation = {method: scores(y, p) for method, p in crossfit.items()}
    winner = max(methods, key=lambda method: (validation[method]["accuracy"], -validation[method]["log_loss"]))
    fitted = {method: fit(method, x, y) for method in methods}
    summary = {"runs": [path.name for path in args.runs], "selected": winner,
               "validation_oof": validation, "parameters": fitted, "baseline": args.baseline.name}
    keys, labels, test = load(args.runs, "test")
    if set(students).intersection(uid for uid, _ in keys):
        raise ValueError("Student overlap between validation and test")
    summary["test"] = {}
    for method in methods:
        path = args.output / method
        path.mkdir()
        probability = predict(fitted[method], test)
        result = {"test": scores(labels, probability), "selective": selective(labels, probability)}
        summary["test"][method] = result["test"]
        (path / "metrics.json").write_text(json.dumps(result, indent=2) + "\n")
        with gzip.open(path / "test.csv.gz", "wt", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(("uid", "t", "label", "probability"))
            writer.writerows((uid, t, label, p) for (uid, t), label, p in zip(keys, labels, probability))
    summary["paired_difference_and_ci"] = bootstrap([args.baseline], [args.output / winner])
    (args.output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
