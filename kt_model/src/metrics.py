import numpy as np
from sklearn.metrics import f1_score, log_loss, roc_auc_score


def scores(labels, probability, threshold=.5):
    prediction = probability >= threshold
    bins = np.minimum((probability * 10).astype(int), 9)
    calibration = np.bincount(bins, weights=probability - labels, minlength=10)
    return {
        "n": len(labels),
        "accuracy": float(np.mean(prediction == labels)),
        "auc": float(roc_auc_score(labels, probability)) if np.unique(labels).size == 2 else None,
        "f1": float(f1_score(labels, prediction, zero_division=0)),
        "brier": float(np.mean((probability - labels) ** 2)),
        "log_loss": float(log_loss(labels, probability.astype(float), labels=[0, 1])),
        "ece": float(np.abs(calibration).sum() / len(labels)),
    }


def entropy(probability):
    safe = np.clip(probability.astype(float), 1e-12, 1 - 1e-12)
    return -safe * np.log(safe) - (1 - safe) * np.log1p(-safe)


def selective(labels, probability):
    rank = np.argsort(entropy(probability), kind="stable")
    errors = ((probability >= .5) != labels)[rank]
    result = {"aurc": float(np.mean(np.cumsum(errors) / np.arange(1, len(errors) + 1)))}
    for coverage in (1., .9, .8, .7):
        retained = max(1, int(round(len(rank) * coverage)))
        indices = rank[:retained]
        result[str(coverage)] = {
            **scores(labels[indices], probability[indices]),
            "deferred_error": float(np.mean(errors[retained:])) if retained < len(rank) else None,
        }
    return result
