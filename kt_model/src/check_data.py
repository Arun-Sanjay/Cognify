"""
Quick check: compare train vs test concept base rates to find the anti-correlation bug.
"""
import os
import json
import csv
import numpy as np

KT_MODEL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(KT_MODEL_DIR, "data", "synthetic")

with open(os.path.join(DATA_DIR, "data_config.json"), "r") as f:
    data_config = json.load(f)

def load_sequences(csv_path):
    rows = []
    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            c_ids = [x.strip() for x in row["concepts"].split(",") if x.strip()]
            r_vals = [int(x) for x in row["responses"].split(",") if x.strip()]
            n = min(len(c_ids), len(r_vals))
            if n < 2:
                continue
            rows.append({"concepts": c_ids[:n], "responses": r_vals[:n]})
    return rows

train_rows = load_sequences(os.path.join(DATA_DIR, "train_valid.csv"))
test_rows  = load_sequences(os.path.join(DATA_DIR, "test.csv"))

# Train concept stats
train_correct = {}
train_total = {}
for row in train_rows:
    for c, r in zip(row["concepts"], row["responses"]):
        train_total[c] = train_total.get(c, 0) + 1
        train_correct[c] = train_correct.get(c, 0) + r

# Test concept stats
test_correct = {}
test_total = {}
for row in test_rows:
    for c, r in zip(row["concepts"], row["responses"]):
        test_total[c] = test_total.get(c, 0) + 1
        test_correct[c] = test_correct.get(c, 0) + r

print(f"{'Concept':<40} {'TrainRate':>10} {'TestRate':>10} {'TrainN':>8} {'TestN':>8}")
print("-" * 76)

all_rates = []
for c in sorted(train_total.keys()):
    tr = train_correct[c] / train_total[c]
    te = test_correct.get(c, 0) / max(test_total.get(c, 1), 1)
    all_rates.append((c, tr, te, train_total[c], test_total.get(c, 0)))
    print(f"{c:<40} {tr:>10.3f} {te:>10.3f} {train_total[c]:>8} {test_total.get(c, 0):>8}")

# Correlation between train and test rates
train_rates = np.array([r[1] for r in all_rates])
test_rates = np.array([r[2] for r in all_rates])
corr = np.corrcoef(train_rates, test_rates)[0, 1]
print(f"\nCorrelation between train and test concept base rates: {corr:.4f}")
