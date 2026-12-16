"""Export a trained AKT run for the Cognify app (bridge/src/knowledgeTracing/).

    python src/export_app_model.py runs/cognify-maths/akt --data runs/cognify-maths/data \
        --learner-model runs/cognify-maths/learner-model --output models/cognify-maths-akt.json

The bridge runs the model in plain TypeScript, so the file is JSON: the
configuration, the skill and question IDs in index order, every weight as
base64 little-endian float32, the calibration temperature and the entropy
above which the model counts as unsure (both chosen on validation students).

`--parity-fixture` writes a tiny untrained model with PyTorch's own outputs
instead, which the bridge's tests compare their arithmetic against.
"""
import argparse
import base64
import json
from pathlib import Path

import numpy as np
import torch

from compare import predictions
from metrics import entropy, scores, selective
from models.akt import AKT

FORMAT_VERSION = 1


def tensors(model):
    return {name: {"shape": list(value.shape),
                   "data": base64.b64encode(value.detach().cpu().numpy().astype("<f4").tobytes()).decode("ascii")}
            for name, value in model.state_dict().items()}


def rounded(values):
    return {key: round(value, 4) if isinstance(value, float) else value for key, value in values.items()}


def summary(path):
    labels, probability = (np.array(column) for column in zip(*predictions(path).values()))
    return {**rounded(scores(labels, probability)),
            "accuracyAt80Coverage": round(selective(labels, probability)["0.8"]["accuracy"], 4)}


def export(args):
    result = json.loads((args.run / "metrics.json").read_text())
    config = result["config"]
    if config["model"] != "akt" or config["prerequisites"] != "none":
        raise SystemExit("The bridge runs AKT without prerequisite attention")
    mapping = json.loads((args.data / "keyid2idx.json").read_text())
    source = json.loads((args.data / "source.json").read_text())
    ids = {name: sorted(index, key=index.get) for name, index in mapping.items()}
    model = AKT(len(ids["questions"]), len(ids["concepts"]), d_model=config["width"],
                item_bias=config["item_bias"], history_features=config["history_features"])
    model.load_state_dict(torch.load(args.run / "best.pt", map_location="cpu", weights_only=True))
    evaluation = {"akt": summary(args.run)}
    if args.learner_model:
        evaluation["learnerModel"] = summary(args.learner_model)
    payload = {
        "formatVersion": FORMAT_VERSION,
        "name": "AKT",
        "trainedOn": "simulated students",
        "graphContentHash": source["graphContentHash"],
        "training": {**{key: source[key] for key in ("seed", "students", "testStudents")},
                     "epochs": result["best_epoch"], "parameters": result["parameters"]},
        "evaluation": evaluation,
        "width": config["width"],
        "heads": 4,
        "longestHistory": 120,
        "temperature": result["temperature"],
        # The benchmark's cutoff is on uncalibrated entropy; so is the bridge's check.
        "unsureAboveEntropy": result["validation_entropy_cutoff"],
        "skillIds": ids["concepts"],
        "itemIds": ids["questions"],
        "tensors": tensors(model),
    }
    args.output.write_text(json.dumps(payload) + "\n")
    print(json.dumps(evaluation, indent=2), f"\n{args.output}: {args.output.stat().st_size / 1e6:.1f} MB")


def parity_fixture(output):
    torch.manual_seed(7)
    questions, concepts = 6, 3
    model = AKT(questions, concepts, d_model=8, num_heads=4, item_bias=True, history_features=True).eval()
    with torch.no_grad():
        model.item_bias.weight.normal_()
        model.history_bias.weight.normal_()
        model.question_self_attn.raw_decay.normal_()
    q = torch.randint(questions, (4, 12))
    c = q % concepts
    r = torch.randint(2, (4, 12))
    with torch.no_grad():
        probability = model(q, c, r).double()
    payload = {
        "model": {"formatVersion": FORMAT_VERSION, "name": "AKT", "trainedOn": "nothing (test fixture)",
                  "graphContentHash": "", "training": {}, "evaluation": {}, "width": 8, "heads": 4,
                  "longestHistory": 120, "temperature": 1.0, "unsureAboveEntropy": 0.6,
                  "skillIds": [f"S{index}" for index in range(concepts)],
                  "itemIds": [f"Q{index}" for index in range(questions)], "tensors": tensors(model)},
        "sequences": [{"questions": q[row].tolist(), "responses": r[row].tolist(),
                       "probabilities": probability[row].tolist(),
                       "entropies": entropy(probability[row].numpy()).tolist()} for row in range(len(q))],
    }
    output.write_text(json.dumps(payload) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("run", type=Path, nargs="?")
    parser.add_argument("--data", type=Path)
    parser.add_argument("--learner-model", type=Path, help="the app's learner model's predictions on the same test students")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--parity-fixture", action="store_true")
    args = parser.parse_args()
    if args.parity_fixture:
        parity_fixture(args.output)
    elif args.run and args.data:
        export(args)
    else:
        parser.error("a run and --data are needed")


if __name__ == "__main__":
    main()
