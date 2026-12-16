"""Train or replay a model on the fixed Cognify benchmark."""
import argparse
import csv
import gzip
import hashlib
import json
import platform
import random
import subprocess
from pathlib import Path
from time import perf_counter

import numpy as np
import torch
from scipy.optimize import minimize_scalar
from scipy.special import expit, logit
from torch.nn import functional as F
from torch.utils.data import DataLoader

from data import DATA, ROOT, collate, load_data
from metrics import entropy, scores, selective
from models.akt import AKT
from models.bkt import BKT
from models.dkt import DKT
from models.sakt import SAKT


def target_rows(students):
    for uid, questions, concepts, responses in students:
        seen = {concepts[0]}
        for index in range(1, len(responses)):
            concept = concepts[index]
            yield uid, index, questions[index], concept, responses[index], concept not in seen
            seen.add(concept)


def neural_model(args, nq, nc, mapping, concepts):
    if args.model == "dkt":
        return DKT(nq, nc, dropout=args.dropout)
    if args.model == "sakt":
        return SAKT(nq, width=args.width, dropout=args.dropout)
    prerequisites = None
    if args.prerequisites != "none":
        pairs = [(mapping["concepts"][source], int(target))
                 for target, concept in concepts.items() for source in concept["prerequisites"]]
        if args.prerequisites == "shuffled":
            alternatives = [(source, target) for source in range(nc) for target in range(source + 1, nc)
                            if (source, target) not in pairs]
            pairs = random.Random(42).sample(alternatives, len(pairs))
        prerequisites = torch.zeros(nc, nc, dtype=torch.bool)
        for source, target in pairs:
            prerequisites[source, target] = True
    return AKT(nq, nc, d_model=args.width, dropout=args.dropout, item_bias=args.item_bias,
               history_features=args.history_features, prerequisites=prerequisites)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=("akt", "dkt", "sakt", "bkt"))
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--data", type=Path, default=DATA)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--epochs", type=int, default=15)
    parser.add_argument("--batch-size", type=int, default=128)
    parser.add_argument("--width", type=int, default=128)
    parser.add_argument("--dropout", type=float, default=.2)
    parser.add_argument("--lr", type=float, default=.001)
    parser.add_argument("--weight-decay", type=float, default=.0001)
    parser.add_argument("--warmup", action="store_true")
    parser.add_argument("--item-bias", action="store_true")
    parser.add_argument("--history-features", action="store_true")
    parser.add_argument("--prerequisites", choices=("none", "real", "shuffled"), default="none")
    parser.add_argument("--validation-only", action="store_true")
    checkpoint = parser.add_mutually_exclusive_group()
    checkpoint.add_argument("--checkpoint", type=Path)
    checkpoint.add_argument("--initialize", type=Path, help="Fine-tune a checkpoint on the fixed training split")
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()
    if args.epochs < 1 or args.batch_size < 1:
        parser.error("epochs and batch-size must be positive")
    if (args.checkpoint or args.initialize) and args.model == "bkt":
        parser.error("checkpoint replay is available for neural models")
    args.run.mkdir(parents=True, exist_ok=False)
    torch.set_num_threads(args.threads)
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    data, mapping, concepts, manifest = load_data(args.data)
    nq, nc = (len(mapping[name]) for name in ("questions", "concepts"))
    phases = ("val",) if args.validation_only else ("val", "test")
    rows = {phase: list(target_rows(data[phase])) for phase in phases}
    labels = {phase: np.array([row[4] for row in rows[phase]]) for phase in phases}
    result = {"config": vars(args), "python": platform.python_version(), "torch": torch.__version__,
              "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()}
    result["source_sha256"] = {str(source.relative_to(ROOT)): hashlib.sha256(source.read_bytes()).hexdigest()
                               for source in sorted((ROOT / "src").rglob("*.py"))}
    (args.run / "manifest.json").write_text(json.dumps(manifest, indent=2))
    started = perf_counter()
    if args.model == "bkt":
        model = BKT(nc).fit(data["train"], args.seed)
        (args.run / "parameters.json").write_text(json.dumps(model.parameters, indent=2))
        result["parameters"] = nc * 4

        def predict(phase):
            return np.fromiter(model.predict(data[phase]), dtype=float)
    else:
        loaders = {phase: DataLoader(data[phase], batch_size=args.batch_size,
                                     shuffle=phase == "train", collate_fn=collate)
                   for phase in ("train", *phases)}
        model = neural_model(args, nq, nc, mapping, concepts).to(args.device)
        result["parameters"] = sum(parameter.numel() for parameter in model.parameters())

        @torch.inference_mode()
        def predict(phase):
            model.eval()
            probabilities = []
            for q, c, r, mask in loaders[phase]:
                q, c, r, mask = (tensor.to(args.device) for tensor in (q, c, r, mask))
                probabilities.append(model(q, c, r)[mask].cpu().numpy())
            return np.concatenate(probabilities)

        if args.checkpoint:
            state = torch.load(args.checkpoint, map_location=args.device, weights_only=True)
            model.load_state_dict(state.get("model_state_dict", state))
        else:
            if args.initialize:
                state = torch.load(args.initialize, map_location=args.device, weights_only=True)
                keys = model.load_state_dict(state.get("model_state_dict", state), strict=False)
                allowed = {"item_bias.weight", "history_bias.weight", "prerequisite_bias"}
                if keys.unexpected_keys or set(keys.missing_keys) - allowed:
                    raise ValueError(f"Incompatible initialization checkpoint: {keys}")
            optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay)
            cosine = torch.optim.lr_scheduler.CosineAnnealingLR(
                optimizer, T_max=max(1, args.epochs - int(args.warmup)), eta_min=1e-5)
            scheduler = cosine
            if args.warmup:
                linear = torch.optim.lr_scheduler.LinearLR(optimizer, start_factor=.1, total_iters=1)
                scheduler = torch.optim.lr_scheduler.SequentialLR(optimizer, [linear, cosine], milestones=[1])
            result["history"] = []
            best_auc, best_epoch = -1., 0
            checkpoint = args.run / "best.pt"
            if args.initialize:
                initial = scores(labels["val"], predict("val"))
                best_auc = initial["auc"] if initial["auc"] is not None else .5
                result["initial_validation"] = initial
                torch.save(model.state_dict(), checkpoint)
            for epoch in range(1, args.epochs + 1):
                model.train()
                for q, c, r, mask in loaders["train"]:
                    q, c, r, mask = (tensor.to(args.device) for tensor in (q, c, r, mask))
                    optimizer.zero_grad(set_to_none=True)
                    output = model(q, c, r, logits=True)
                    F.binary_cross_entropy_with_logits(output[mask], r[:, 1:][mask].float()).backward()
                    torch.nn.utils.clip_grad_norm_(model.parameters(), 1.)
                    optimizer.step()
                scheduler.step()
                validation = scores(labels["val"], predict("val"))
                print(json.dumps({"epoch": epoch, **validation}), flush=True)
                result["history"].append(validation)
                auc = validation["auc"] if validation["auc"] is not None else .5
                if auc > best_auc:
                    best_auc, best_epoch = auc, epoch
                    torch.save(model.state_dict(), checkpoint)
                if epoch - best_epoch >= 5:
                    break
            result["best_epoch"] = best_epoch
            model.load_state_dict(torch.load(checkpoint, map_location=args.device, weights_only=True))
    result["fit_seconds"] = perf_counter() - started

    validation = predict("val")
    thresholds = np.linspace(.3, .7, 81)
    threshold = float(max(thresholds, key=lambda value: (
        np.mean((validation >= value) == labels["val"]), -abs(value - .5))))
    logits = logit(np.clip(validation.astype(float), 1e-8, 1 - 1e-8))
    temperature = float(minimize_scalar(
        lambda value: np.mean(np.logaddexp(0, logits / value) - labels["val"] * logits / value),
        bounds=(.05, 8), method="bounded").x)
    cutoff = float(np.quantile(entropy(validation), .8))
    result.update({"threshold": threshold, "temperature": temperature, "validation_entropy_cutoff": cutoff})
    for phase in phases:
        begin = perf_counter()
        probability = validation if phase == "val" else predict(phase)
        duration = perf_counter() - begin
        if len(probability) != len(rows[phase]) or not np.isfinite(probability).all():
            raise ValueError(f"Invalid predictions for {phase}")
        truth = labels[phase]
        result[phase] = scores(truth, probability)
        if phase == "test":
            result["test_inference_ms_per_student"] = 1000 * duration / len(data[phase])
            result["selective"] = selective(truth, probability)
            retained = entropy(probability) <= cutoff
            result["validation_policy_test_coverage"] = float(retained.mean())
            result["validation_policy_test_scores"] = scores(truth[retained], probability[retained]) if retained.any() else None
            result["threshold_test"] = scores(truth, probability, threshold)
            calibrated = expit(logit(np.clip(probability.astype(float), 1e-8, 1 - 1e-8)) / temperature)
            result["calibration_test"] = scores(truth, calibrated)
            metadata = np.array([(row[1], row[3], row[5]) for row in rows[phase]], dtype=int)
            length, concept, first = metadata.T
            subject = np.array([concepts[str(index)]["subject"] for index in concept])
            slices = {"first_concept": first == 1, "repeat_concept": first == 0,
                      "history_1_5": length <= 5, "history_6_20": (length > 5) & (length <= 20),
                      "history_21_plus": length > 20}
            slices.update({name: subject == name for name in np.unique(subject)})
            result["slices"] = {key: scores(truth[mask], probability[mask])
                                for key, mask in slices.items() if mask.any()}
        with gzip.open(args.run / f"{phase}.csv.gz", "wt", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(("uid", "t", "question", "concept", "label", "first_concept", "probability"))
            writer.writerows((*row, float(pred)) for row, pred in zip(rows[phase], probability))
    (args.run / "metrics.json").write_text(json.dumps(result, indent=2, default=str) + "\n")
    print(json.dumps({phase: result[phase] for phase in phases}, indent=2))


if __name__ == "__main__":
    main()
