"""Shared student split and causal target indexing."""
import csv
import hashlib
import json
import random
from pathlib import Path

import torch
from torch.nn.utils.rnn import pad_sequence

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "synthetic"


def load_data(path=DATA):
    filenames = ("train_valid.csv", "test.csv", "keyid2idx.json", "concept_map.json")
    hashes = {name: hashlib.sha256((path / name).read_bytes()).hexdigest() for name in filenames}
    mapping = json.loads((path / "keyid2idx.json").read_text())
    concepts = json.loads((path / "concept_map.json").read_text())
    if any(sorted(ids.values()) != list(range(len(ids))) for ids in mapping.values()):
        raise ValueError("Mapping must use contiguous IDs")
    if {entry["id"] for entry in concepts.values()} != set(mapping["concepts"]):
        raise ValueError("Concept metadata does not match mapping")
    seen = set()

    def read(name):
        students = []
        with (path / name).open(newline="") as stream:
            for row in csv.DictReader(stream):
                uid = row["uid"]
                question = [mapping["questions"][item] for item in row["questions"].split(",")]
                concept = [mapping["concepts"][item] for item in row["concepts"].split(",")]
                response = list(map(int, row["responses"].split(",")))
                if uid in seen or not (2 <= len(question) == len(concept) == len(response) <= 120):
                    raise ValueError(f"Invalid sequence for {uid}")
                if set(response) - {0, 1}:
                    raise ValueError(f"Invalid response for {uid}")
                seen.add(uid)
                students.append((uid, question, concept, response))
        return students

    students = read("train_valid.csv")
    random.Random(42).shuffle(students)
    split = int(.85 * len(students))
    partitions = {"train": students[:split], "val": students[split:], "test": read("test.csv")}
    manifest = {"sha256": hashes, "split_seed": 42}
    manifest["students"] = {name: [row[0] for row in rows] for name, rows in partitions.items()}
    return partitions, mapping, concepts, manifest


def collate(rows):
    q, c, r = (pad_sequence([torch.tensor(row[index]) for row in rows], batch_first=True)
               for index in (1, 2, 3))
    lengths = torch.tensor([len(row[3]) for row in rows])
    mask = torch.arange(1, q.shape[1]) < lengths[:, None]
    return q, c, r, mask
