"""
Fast diagnostic: check if synthetic KT data has learnable signal.
No training — just baseline heuristics on the raw CSVs.
"""
import os
import json
import csv
import numpy as np

KT_MODEL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(KT_MODEL_DIR, "data", "synthetic")

with open(os.path.join(DATA_DIR, "keyid2idx.json"), "r") as f:
    keyid2idx = json.load(f)
with open(os.path.join(DATA_DIR, "data_config.json"), "r") as f:
    data_config = json.load(f)

c2idx = keyid2idx["concepts"]
NUM_C = data_config["synthetic_diploma"]["num_c"]

def load_sequences(csv_path):
    rows = []
    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            q_ids = [int(x) for x in row["questions"].split(",") if x.strip()]
            c_ids = [x.strip() for x in row["concepts"].split(",") if x.strip()]
            r_vals = [int(x) for x in row["responses"].split(",") if x.strip()]
            n = min(len(q_ids), len(c_ids), len(r_vals))
            if n < 2:
                continue
            rows.append({"questions": q_ids[:n], "concepts": c_ids[:n], "responses": r_vals[:n]})
    return rows

train_rows = load_sequences(os.path.join(DATA_DIR, "train_valid.csv"))
test_rows  = load_sequences(os.path.join(DATA_DIR, "test.csv"))

# Collect all (concept, response) pairs from train for base-rate baseline
concept_correct = {}
concept_total = {}
all_correct = 0
all_total = 0

for row in train_rows:
    for c, r in zip(row["concepts"], row["responses"]):
        concept_total[c] = concept_total.get(c, 0) + 1
        concept_correct[c] = concept_correct.get(c, 0) + r
        all_total += 1
        all_correct += r

base_rate = all_correct / all_total
print(f"Overall base rate (P(correct)): {base_rate:.4f}")
print(f"Concepts with data: {len(concept_total)} / {NUM_C}")
print(f"Concept base rates (sample):")
for c in sorted(concept_total, key=lambda x: concept_correct[x] / concept_total[x])[:5]:
    print(f"  {c}: {concept_correct[c]}/{concept_total[c]} = {concept_correct[c]/concept_total[c]:.3f}")
for c in sorted(concept_total, key=lambda x: concept_correct[x] / concept_total[x])[-5:]:
    print(f"  {c}: {concept_correct[c]}/{concept_total[c]} = {concept_correct[c]/concept_total[c]:.3f}")

# Baseline 1: Predict concept base rate for each test sample
def eval_concept_base_rate(rows):
    y_true, y_score = [], []
    for row in rows:
        for c, r in zip(row["concepts"], row["responses"]):
            rate = concept_correct.get(c, 0) / max(concept_total.get(c, 1), 1)
            y_true.append(r)
            y_score.append(rate)
    return np.array(y_true), np.array(y_score)

# Baseline 2: Predict recent accuracy (last 3 responses on same concept)
def eval_recent_accuracy(rows, window=3):
    y_true, y_score = [], []
    for row in rows:
        hist = {}  # concept -> list of recent responses
        for c, r in zip(row["concepts"], row["responses"]):
            recent = hist.get(c, [])[-window:]
            rate = np.mean(recent) if recent else base_rate
            y_true.append(r)
            y_score.append(rate)
            hist.setdefault(c, []).append(r)
    return np.array(y_true), np.array(y_score)

# Baseline 3: Predict student-level base rate (split by first-half vs second-half performance)
def eval_student_level(rows):
    y_true, y_score = [], []
    for row in rows:
        L = len(row["responses"])
        mid = L // 2
        first_half_acc = np.mean(row["responses"][:mid])
        second_half = row["responses"][mid:]
        for r in second_half:
            y_true.append(r)
            y_score.append(first_half_acc)
    return np.array(y_true), np.array(y_score)

def roc_auc(y_true, y_score):
    y_true = np.asarray(y_true).astype(int)
    y_score = np.asarray(y_score, dtype=float)
    n_pos = int(np.sum(y_true == 1))
    n_neg = int(np.sum(y_true == 0))
    if n_pos == 0 or n_neg == 0:
        return 0.5
    # Sort ASCENDING so rank 1 = lowest score (Mann-Whitney U convention)
    order = np.argsort(y_score, kind="mergesort")
    y_sorted = y_true[order]
    s_sorted = y_score[order]
    ranks = np.empty(len(s_sorted), dtype=float)
    i = 0
    n = len(s_sorted)
    while i < n:
        j = i
        while j + 1 < n and s_sorted[j + 1] == s_sorted[i]:
            j += 1
        avg_rank = (i + 1 + j + 1) / 2.0
        ranks[i:j + 1] = avg_rank
        i = j + 1
    sum_ranks_pos = float(np.sum(ranks[y_sorted == 1]))
    return (sum_ranks_pos - n_pos * (n_pos + 1) / 2.0) / (n_pos * n_neg)

def acc(y_true, y_score):
    return float(np.mean((y_score >= 0.5).astype(int) == y_true))

print("\n=== TEST BASELINES ===")
for name, fn in [("Concept base rate", eval_concept_base_rate),
                 ("Recent accuracy (window=3)", eval_recent_accuracy),
                 ("Student level (first-half acc)", eval_student_level)]:
    yt, ys = fn(test_rows)
    print(f"{name}: AUC={roc_auc(yt, ys):.4f} | ACC={acc(yt, ys):.4f} | n={len(yt)}")

# Check class balance in test
all_test_responses = [r for row in test_rows for r in row["responses"]]
print(f"\nTest class balance: P(correct) = {np.mean(all_test_responses):.4f} (n={len(all_test_responses)})")

print("\nDiagnostic complete. If all baselines have AUC ~0.5, the synthetic data has no temporal signal.")
print("If baselines have AUC > 0.55 but the neural model got 0.37, there's a model/labeling bug.")
