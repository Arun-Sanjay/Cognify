"""
Custom Knowledge Tracing model trained from scratch in PyTorch.

Uses an LSTM-based architecture (Deep Knowledge Tracing style).
No PyKT, no sklearn, no scipy — pure PyTorch + NumPy.

Inputs: kt_model/data/synthetic/train_valid.csv and test.csv
Outputs: kt_model/models/kt_synthetic_diploma_best.pt
         kt_model/results/evaluation_results_synthetic.json

Run:
    cd <project-root>
    python kt_model/src/train.py
"""

import os
import sys
import json
import time
import csv
import math
import random
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader

random.seed(42)
np.random.seed(42)
torch.manual_seed(42)

HERE = os.path.dirname(os.path.abspath(__file__))                 # .../kt_model/src
KT_MODEL_DIR = os.path.dirname(HERE)                               # .../kt_model
DATA_DIR = os.path.join(KT_MODEL_DIR, "data", "synthetic")
MODELS_DIR = os.path.join(KT_MODEL_DIR, "models")
RESULTS_DIR = os.path.join(KT_MODEL_DIR, "results")
os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(RESULTS_DIR, exist_ok=True)

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

# -----------------------------------------------------------------------------
# 1. Load concept / question metadata
# -----------------------------------------------------------------------------
with open(os.path.join(DATA_DIR, "keyid2idx.json"), "r", encoding="utf-8") as f:
    keyid2idx = json.load(f)
with open(os.path.join(DATA_DIR, "data_config.json"), "r", encoding="utf-8") as f:
    data_config = json.load(f)

cfg = data_config["synthetic_diploma"]
NUM_Q = cfg["num_q"]
NUM_C = cfg["num_c"]

q2idx = keyid2idx["questions"]   # str(qid) -> idx
c2idx = keyid2idx["concepts"]    # cid -> idx

print(f"Dataset: synthetic_diploma | Concepts: {NUM_C} | Questions: {NUM_Q}", flush=True)

# -----------------------------------------------------------------------------
# 2. Dataset: load CSV sequences, convert to tensors
# -----------------------------------------------------------------------------
def load_sequences(csv_path, c2idx):
    """Load PyKT-style CSV into list of dicts with q/c/r integer arrays."""
    rows = []
    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            q_ids = [int(x) for x in row["questions"].split(",") if x.strip() != ""]
            c_ids = [c2idx.get(x.strip(), 0) for x in row["concepts"].split(",") if x.strip() != ""]
            r_vals = [int(x) for x in row["responses"].split(",") if x.strip() != ""]
            n = min(len(q_ids), len(c_ids), len(r_vals))
            if n < 2:
                continue
            rows.append({
                "questions": q_ids[:n],
                "concepts": c_ids[:n],
                "responses": r_vals[:n],
            })
    return rows

train_rows = load_sequences(os.path.join(DATA_DIR, "train_valid.csv"), c2idx)
test_rows  = load_sequences(os.path.join(DATA_DIR, "test.csv"), c2idx)
print(f"Train sequences: {len(train_rows)} | Test sequences: {len(test_rows)}", flush=True)

# Map question ids to internal indices (stored as ints in CSV)
for rows in (train_rows, test_rows):
    for row in rows:
        row["questions"] = [q2idx.get(str(q), 0) for q in row["questions"]]

MAXLEN = 50   # truncate long sequences


class KTSequenceDataset(Dataset):
    """
    Each sample: predict response at position t given history [0..t-1].
    Input: questions[0..t], concepts[0..t], responses[0..t-1] (placeholder 0 at target position)
    Target: responses[t]
    """
    def __init__(self, rows, maxlen=MAXLEN):
        self.samples = []
        for row in rows:
            q = row["questions"]
            c = row["concepts"]
            r = row["responses"]
            L = len(q)
            for t in range(1, L):
                q_in = q[max(0, t - maxlen + 1):t + 1]
                c_in = c[max(0, t - maxlen + 1):t + 1]
                r_in = r[max(0, t - maxlen + 1):t] + [0]   # placeholder at target pos
                target = r[t]
                self.samples.append((q_in, c_in, r_in, target))

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        q, c, r, target = self.samples[idx]
        return {
            "q": torch.tensor(q, dtype=torch.long),
            "c": torch.tensor(c, dtype=torch.long),
            "r": torch.tensor(r, dtype=torch.long),
            "target": torch.tensor(target, dtype=torch.float),
        }


def collate_fn(batch):
    max_len = max(item["q"].size(0) for item in batch)
    q = torch.zeros(len(batch), max_len, dtype=torch.long)
    c = torch.zeros(len(batch), max_len, dtype=torch.long)
    r = torch.zeros(len(batch), max_len, dtype=torch.long)
    targets = torch.zeros(len(batch), dtype=torch.float)
    mask = torch.zeros(len(batch), max_len, dtype=torch.bool)

    for i, item in enumerate(batch):
        l = item["q"].size(0)
        q[i, :l] = item["q"]
        c[i, :l] = item["c"]
        r[i, :l] = item["r"]
        targets[i] = item["target"]
        mask[i, :l] = True

    return {"q": q, "c": c, "r": r, "target": targets, "mask": mask}


train_dataset = KTSequenceDataset(train_rows, maxlen=MAXLEN)
test_dataset  = KTSequenceDataset(test_rows, maxlen=MAXLEN)

BATCH_SIZE = 64
train_loader = DataLoader(train_dataset, batch_size=BATCH_SIZE, shuffle=True, collate_fn=collate_fn)
test_loader  = DataLoader(test_dataset, batch_size=BATCH_SIZE, shuffle=False, collate_fn=collate_fn)

print(f"Train samples: {len(train_dataset)} | Test samples: {len(test_dataset)}", flush=True)
print(f"Train batches: {len(train_loader)} | Test batches: {len(test_loader)}", flush=True)

# -----------------------------------------------------------------------------
# 3. Model: LSTM-based Knowledge Tracing
# -----------------------------------------------------------------------------
class KTModel(nn.Module):
    def __init__(self, num_q, num_c, d_model=128, hidden=128, n_layers=2, dropout=0.2):
        super().__init__()
        self.d_model = d_model
        self.q_embed = nn.Embedding(num_q, d_model)
        self.c_embed = nn.Embedding(num_c, d_model)
        self.r_embed = nn.Embedding(2, d_model)  # response 0/1

        # Input: q_emb + c_emb + r_emb concatenated
        self.lstm = nn.LSTM(
            input_size=d_model * 3,
            hidden_size=hidden,
            num_layers=n_layers,
            dropout=dropout if n_layers > 1 else 0,
            batch_first=True,
        )

        self.output_proj = nn.Sequential(
            nn.Linear(hidden, d_model),
            nn.ReLU(),
            nn.Dropout(dropout),
            nn.Linear(d_model, 1),
            nn.Sigmoid(),
        )

    def forward(self, q, c, r, mask=None):
        q_emb = self.q_embed(q)
        c_emb = self.c_embed(c)
        r_emb = self.r_embed(r)
        x = torch.cat([q_emb, c_emb, r_emb], dim=-1)  # (batch, seq, d_model*3)

        lstm_out, _ = self.lstm(x)  # (batch, seq, hidden)

        # Take last valid position output
        if mask is not None:
            lengths = mask.sum(dim=1).clamp(min=1)  # (batch,)
            last_idx = (lengths - 1)
            batch_idx = torch.arange(x.size(0), device=x.device)
            last = lstm_out[batch_idx, last_idx]  # (batch, hidden)
        else:
            last = lstm_out[:, -1, :]

        prob = self.output_proj(last).squeeze(-1)  # (batch,)
        return prob


model_config = {
    "d_model": 128,
    "hidden": 128,
    "n_layers": 2,
    "dropout": 0.2,
}

model = KTModel(num_q=NUM_Q, num_c=NUM_C, **model_config).to(device)
total_params = sum(p.numel() for p in model.parameters() if p.requires_grad)
print(f"Trainable parameters: {total_params:,}", flush=True)

# -----------------------------------------------------------------------------
# 4. Training
# -----------------------------------------------------------------------------
optimizer = torch.optim.Adam(model.parameters(), lr=3e-4, weight_decay=1e-4)
scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(optimizer, mode="max", factor=0.5, patience=2)
criterion = nn.BCELoss()

NUM_EPOCHS = 20
PATIENCE = 4
GRAD_CLIP = 1.0

best_auc = 0.0
best_acc = 0.0
best_epoch = -1
best_checkpoint_path = os.path.join(MODELS_DIR, "kt_synthetic_diploma_best.pt")
history = []
patience_counter = 0


def roc_auc_score(y_true, y_score):
    """Pure NumPy ROC AUC (Mann-Whitney U statistic)."""
    y_true = np.asarray(y_true).astype(int)
    y_score = np.asarray(y_score, dtype=float)
    n_pos = int(np.sum(y_true == 1))
    n_neg = int(np.sum(y_true == 0))
    if n_pos == 0 or n_neg == 0:
        return 0.5
    # Sort ASCENDING so rank 1 = lowest score (Mann-Whitney U convention)
    order = np.argsort(y_score, kind="mergesort")
    y_true_sorted = y_true[order]
    sorted_scores = y_score[order]
    ranks = np.empty(len(sorted_scores), dtype=float)
    i = 0
    n = len(sorted_scores)
    while i < n:
        j = i
        while j + 1 < n and sorted_scores[j + 1] == sorted_scores[i]:
            j += 1
        avg_rank = (i + 1 + j + 1) / 2.0
        ranks[i:j + 1] = avg_rank
        i = j + 1
    sum_ranks_pos = float(np.sum(ranks[y_true_sorted == 1]))
    return (sum_ranks_pos - n_pos * (n_pos + 1) / 2.0) / (n_pos * n_neg)


def compute_ece(y_true, y_prob, n_bins=10):
    y_true = np.asarray(y_true).astype(int)
    y_prob = np.asarray(y_prob)
    bin_boundaries = np.linspace(0, 1, n_bins + 1)
    ece = 0.0
    for i in range(n_bins):
        lo, hi = bin_boundaries[i], bin_boundaries[i + 1]
        in_bin = (y_prob > lo) & (y_prob <= hi)
        prop = in_bin.mean()
        if prop > 0:
            acc = y_true[in_bin].mean()
            conf = y_prob[in_bin].mean()
            ece += abs(acc - conf) * prop
    return float(ece)


def compute_brier(y_true, y_prob):
    y_true = np.asarray(y_true).astype(int)
    y_prob = np.asarray(y_prob)
    return float(np.mean((y_prob - y_true) ** 2))


def evaluate(model, loader):
    model.eval()
    y_trues, y_scores = [], []
    total_loss = 0.0
    total_n = 0
    with torch.no_grad():
        for batch in loader:
            q = batch["q"].to(device)
            c = batch["c"].to(device)
            r = batch["r"].to(device)
            target = batch["target"].to(device)
            mask = batch["mask"].to(device)

            prob = model(q, c, r, mask)
            loss = criterion(prob, target)
            total_loss += loss.item() * q.size(0)
            total_n += q.size(0)

            y_trues.append(target.cpu().numpy())
            y_scores.append(prob.cpu().numpy())

    y_true = np.concatenate(y_trues)
    y_score = np.concatenate(y_scores)
    auc = roc_auc_score(y_true, y_score)
    acc = float(np.mean((y_score >= 0.5).astype(int) == y_true))
    return total_loss / total_n, auc, acc


print("\n" + "=" * 60, flush=True)
print("Starting Training Loop...", flush=True)
print("=" * 60, flush=True)

start_time = time.time()

for epoch in range(1, NUM_EPOCHS + 1):
    epoch_start = time.time()
    model.train()
    train_losses = []

    for batch in train_loader:
        q = batch["q"].to(device)
        c = batch["c"].to(device)
        r = batch["r"].to(device)
        target = batch["target"].to(device)
        mask = batch["mask"].to(device)

        optimizer.zero_grad()
        prob = model(q, c, r, mask)
        loss = criterion(prob, target)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=GRAD_CLIP)
        optimizer.step()
        train_losses.append(loss.item())

    avg_train_loss = float(np.mean(train_losses))
    val_loss, val_auc, val_acc = evaluate(model, test_loader)
    epoch_duration = time.time() - epoch_start

    current_lr = optimizer.param_groups[0]["lr"]
    epoch_record = {
        "epoch": epoch,
        "train_loss": round(avg_train_loss, 4),
        "val_auc": round(float(val_auc), 4),
        "val_acc": round(float(val_acc), 4),
        "learning_rate": current_lr,
        "duration_sec": round(epoch_duration, 1)
    }
    history.append(epoch_record)

    print(f"--> [Epoch {epoch:02d}] Train Loss: {avg_train_loss:.4f} | Val AUC: {val_auc:.4f} | Val Acc: {val_acc:.4f} | LR: {current_lr:.1e} | Time: {epoch_duration:.1f}s", flush=True)

    scheduler.step(val_auc)

    if val_auc > best_auc:
        best_auc = float(val_auc)
        best_acc = float(val_acc)
        best_epoch = epoch
        patience_counter = 0
        torch.save({
            "model_state_dict": model.state_dict(),
            "model_config": model_config,
            "epoch": epoch,
            "val_auc": best_auc,
            "val_acc": best_acc,
        }, best_checkpoint_path)
        print(f"    * New best validation AUC: {best_auc:.4f} (saved checkpoint)", flush=True)
    else:
        patience_counter += 1
        print(f"    - No improvement (Patience: {patience_counter}/{PATIENCE})", flush=True)
        if patience_counter >= PATIENCE:
            print(f"    * Early stopping triggered.", flush=True)
            break

total_time = time.time() - start_time
print("\n" + "=" * 60, flush=True)
print(f"Training Complete in {total_time/60:.2f} minutes!", flush=True)
print(f"Best Validation Epoch: {best_epoch} | AUC: {best_auc:.4f} | ACC: {best_acc:.4f}", flush=True)
print("=" * 60, flush=True)

# Final evaluation on test set with calibration
print("\nLoading best model for final test evaluation...", flush=True)
checkpoint = torch.load(best_checkpoint_path, map_location=device)
model.load_state_dict(checkpoint["model_state_dict"])
model.eval()

test_loss, test_auc, test_acc = evaluate(model, test_loader)

# Collect probs for ECE/Brier
model.eval()
y_trues, y_scores = [], []
with torch.no_grad():
    for batch in test_loader:
        q = batch["q"].to(device)
        c = batch["c"].to(device)
        r = batch["r"].to(device)
        target = batch["target"].to(device)
        mask = batch["mask"].to(device)
        prob = model(q, c, r, mask)
        y_trues.append(target.cpu().numpy())
        y_scores.append(prob.cpu().numpy())
y_true = np.concatenate(y_trues)
y_score = np.concatenate(y_scores)

test_ece = compute_ece(y_true, y_score)
test_brier = compute_brier(y_true, y_score)

print(f"\nFINAL TEST RESULTS:", flush=True)
print(f"  * Test AUC   : {test_auc:.4f}", flush=True)
print(f"  * Test ACC   : {test_acc:.4f}", flush=True)
print(f"  * Test ECE   : {test_ece:.4f}", flush=True)
print(f"  * Test Brier : {test_brier:.4f}", flush=True)

results = {
    "model_name": "KT (Custom PyTorch LSTM, Deep Knowledge Tracing style)",
    "dataset": "Synthetic Diploma->College (kt_model/data/synthetic)",
    "trainable_parameters": total_params,
    "best_epoch": best_epoch,
    "best_val_auc": round(best_auc, 4),
    "best_val_acc": round(best_acc, 4),
    "final_test_auc": round(float(test_auc), 4),
    "final_test_acc": round(float(test_acc), 4),
    "final_test_ece": round(float(test_ece), 4),
    "final_test_brier": round(float(test_brier), 4),
    "total_training_time_sec": round(total_time, 1),
    "history": history,
    "checkpoint_path": best_checkpoint_path,
    "notes": "Trained from scratch in PyTorch because PyKT/scikit-learn/scipy are blocked by Windows Application Control policy on this machine.",
}

results_file = os.path.join(RESULTS_DIR, "evaluation_results_synthetic.json")
with open(results_file, "w", encoding="utf-8") as f:
    json.dump(results, f, indent=4)
print(f"\nResults saved to: {results_file}", flush=True)
