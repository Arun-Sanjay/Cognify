"""
Baseline 1: Deep Knowledge Tracing (DKT - Piech et al., NeurIPS 2015)
Pure PyTorch + NumPy implementation (immune to Windows DLL Application Control blocks).

Evaluates causal next-step prediction across sequences:
Input at step t: (q_t, c_t, r_t) -> LSTM -> predict probability for target question q_{t+1}.
"""
import os
import json
import csv
import time
import math
import random
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader

random.seed(42)
np.random.seed(42)
torch.manual_seed(42)

HERE = os.path.dirname(os.path.abspath(__file__))
KT_MODEL_DIR = os.path.dirname(HERE)
DATA_DIR = os.path.join(KT_MODEL_DIR, "data", "synthetic")
MODELS_DIR = os.path.join(KT_MODEL_DIR, "models")
RESULTS_DIR = os.path.join(KT_MODEL_DIR, "results")

os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(RESULTS_DIR, exist_ok=True)

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

# -----------------------------------------------------------------------------
# 1. Pure NumPy Evaluation Metrics (AUC, ACC, ECE, Brier)
# -----------------------------------------------------------------------------
def compute_roc_auc(y_true, y_score):
    y_true = np.asarray(y_true).astype(int)
    y_score = np.asarray(y_score, dtype=float)
    n_pos = int(np.sum(y_true == 1))
    n_neg = int(np.sum(y_true == 0))
    if n_pos == 0 or n_neg == 0:
        return 0.5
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
    return float((sum_ranks_pos - n_pos * (n_pos + 1) / 2.0) / (n_pos * n_neg))

def compute_accuracy(y_true, y_score, threshold=0.5):
    preds = (np.asarray(y_score) >= threshold).astype(int)
    return float(np.mean(preds == np.asarray(y_true).astype(int)))

def compute_ece(y_true, y_score, n_bins=10):
    y_true = np.asarray(y_true).astype(int)
    y_prob = np.asarray(y_score, dtype=float)
    bin_boundaries = np.linspace(0, 1, n_bins + 1)
    ece = 0.0
    for lo, hi in zip(bin_boundaries[:-1], bin_boundaries[1:]):
        mask = (y_prob > lo) & (y_prob <= hi)
        prop = mask.mean()
        if prop > 0:
            ece += np.abs(y_prob[mask].mean() - y_true[mask].mean()) * prop
    return float(ece)

def compute_brier(y_true, y_score):
    return float(np.mean((np.asarray(y_score) - np.asarray(y_true).astype(int)) ** 2))

# -----------------------------------------------------------------------------
# 2. Data Loading & Sequence Dataset
# -----------------------------------------------------------------------------
with open(os.path.join(DATA_DIR, "keyid2idx.json"), "r", encoding="utf-8") as f:
    keyid2idx = json.load(f)

q2idx = keyid2idx["questions"]
c2idx = keyid2idx["concepts"]
NUM_Q = len(q2idx)
NUM_C = len(c2idx)

print(f"DKT Setup: {NUM_Q} Questions | {NUM_C} Concepts | Device: {device}")

def load_sequences(csv_path):
    sequences = []
    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            qs = [q2idx.get(str(x.strip()), 0) for x in row["questions"].split(",") if x.strip()]
            cs = [c2idx.get(x.strip(), 0) for x in row["concepts"].split(",") if x.strip()]
            rs = [int(x.strip()) for x in row["responses"].split(",") if x.strip()]
            n = min(len(qs), len(cs), len(rs))
            if n >= 3:
                sequences.append({"q": qs[:n], "c": cs[:n], "r": rs[:n]})
    return sequences

all_train_seqs = load_sequences(os.path.join(DATA_DIR, "train_valid.csv"))
test_seqs      = load_sequences(os.path.join(DATA_DIR, "test.csv"))

# 80/20 train/valid split on student level
random.shuffle(all_train_seqs)
split_idx = int(len(all_train_seqs) * 0.85)
train_seqs = all_train_seqs[:split_idx]
val_seqs   = all_train_seqs[split_idx:]

print(f"Student sequences: Train: {len(train_seqs)} | Val: {len(val_seqs)} | Test: {len(test_seqs)}")

class DKTDataset(Dataset):
    def __init__(self, sequences, maxlen=120):
        self.sequences = sequences
        self.maxlen = maxlen

    def __len__(self):
        return len(self.sequences)

    def __getitem__(self, idx):
        item = self.sequences[idx]
        q = item["q"][-self.maxlen:]
        c = item["c"][-self.maxlen:]
        r = item["r"][-self.maxlen:]
        return {
            "q": torch.tensor(q, dtype=torch.long),
            "c": torch.tensor(c, dtype=torch.long),
            "r": torch.tensor(r, dtype=torch.long),
            "len": len(q),
        }

def collate_dkt(batch):
    max_len = max(item["len"] for item in batch)
    bsz = len(batch)
    q = torch.zeros(bsz, max_len, dtype=torch.long)
    c = torch.zeros(bsz, max_len, dtype=torch.long)
    r = torch.zeros(bsz, max_len, dtype=torch.long)
    mask = torch.zeros(bsz, max_len - 1, dtype=torch.bool)

    for i, item in enumerate(batch):
        l = item["len"]
        q[i, :l] = item["q"]
        c[i, :l] = item["c"]
        r[i, :l] = item["r"]
        mask[i, :l - 1] = True

    return {"q": q, "c": c, "r": r, "mask": mask}

BATCH_SIZE = 128
train_loader = DataLoader(DKTDataset(train_seqs), batch_size=BATCH_SIZE, shuffle=True, collate_fn=collate_dkt)
val_loader   = DataLoader(DKTDataset(val_seqs),   batch_size=BATCH_SIZE, shuffle=False, collate_fn=collate_dkt)
test_loader  = DataLoader(DKTDataset(test_seqs),  batch_size=BATCH_SIZE, shuffle=False, collate_fn=collate_dkt)

# -----------------------------------------------------------------------------
# 3. Model Architecture: Deep Knowledge Tracing (LSTM)
# -----------------------------------------------------------------------------
class DKT(nn.Module):
    def __init__(self, num_q, num_c, d_model=64, hidden_dim=64, num_layers=2, dropout=0.2):
        super().__init__()
        self.num_q = num_q
        self.d_model = d_model
        # Interaction embedding: 2 * num_q (question + correctness)
        self.interaction_emb = nn.Embedding(2 * num_q, d_model)
        self.concept_emb = nn.Embedding(num_c, d_model)

        self.lstm = nn.LSTM(
            input_size=d_model * 2,
            hidden_size=hidden_dim,
            num_layers=num_layers,
            dropout=dropout if num_layers > 1 else 0.0,
            batch_first=True,
        )
        self.dropout = nn.Dropout(dropout)
        # Predict probability for each of the num_q questions
        self.fc_out = nn.Linear(hidden_dim, num_q)
        self.sigmoid = nn.Sigmoid()

    def forward(self, q, c, r):
        # Steps 0 to T-2 provide input interactions
        q_in = q[:, :-1]
        c_in = c[:, :-1]
        r_in = r[:, :-1]

        # Interaction index: q + r * num_q
        inter_idx = q_in + r_in * self.num_q
        x_inter = self.interaction_emb(inter_idx)
        x_concept = self.concept_emb(c_in)
        x = torch.cat([x_inter, x_concept], dim=-1)

        h, _ = self.lstm(x)
        h = self.dropout(h)
        logits = self.fc_out(h)
        preds = self.sigmoid(logits)

        # Target questions to evaluate at steps 1 to T-1
        next_q = q[:, 1:].unsqueeze(-1)
        # Gather predictions for the actual questions answered at next step
        y_hat = torch.gather(preds, dim=2, index=next_q).squeeze(-1)
        return y_hat

# -----------------------------------------------------------------------------
# 4. Evaluation Function
# -----------------------------------------------------------------------------
def evaluate_model(model, loader):
    model.eval()
    all_targets = []
    all_preds = []
    with torch.no_grad():
        for batch in loader:
            q = batch["q"].to(device)
            c = batch["c"].to(device)
            r = batch["r"].to(device)
            mask = batch["mask"].to(device)

            y_hat = model(q, c, r)
            targets = r[:, 1:].float()

            y_hat_masked = torch.masked_select(y_hat, mask).cpu().numpy()
            targets_masked = torch.masked_select(targets, mask).cpu().numpy()

            all_preds.extend(y_hat_masked.tolist())
            all_targets.extend(targets_masked.tolist())

    auc = compute_roc_auc(all_targets, all_preds)
    acc = compute_accuracy(all_targets, all_preds)
    ece = compute_ece(all_targets, all_preds)
    brier = compute_brier(all_targets, all_preds)
    return auc, acc, ece, brier

# -----------------------------------------------------------------------------
# 5. Training Loop
# -----------------------------------------------------------------------------
def main():
    print("=" * 65)
    print("Training Baseline: DKT (Deep Knowledge Tracing - LSTM)")
    print("=" * 65)

    model = DKT(num_q=NUM_Q, num_c=NUM_C, d_model=64, hidden_dim=64, num_layers=2, dropout=0.2).to(device)
    total_params = sum(p.numel() for p in model.parameters() if p.requires_grad)
    print(f"Trainable Parameters: {total_params:,}")

    optimizer = torch.optim.Adam(model.parameters(), lr=1e-3, weight_decay=1e-5)
    criterion = nn.BCELoss()

    best_val_auc = 0.0
    best_epoch = 0
    patience = 4
    patience_cnt = 0
    checkpoint_path = os.path.join(MODELS_DIR, "dkt_baseline_best.pt")

    history = []
    start_time = time.time()
    EPOCHS = 12

    for epoch in range(1, EPOCHS + 1):
        ep_start = time.time()
        model.train()
        train_losses = []

        for batch in train_loader:
            q = batch["q"].to(device)
            c = batch["c"].to(device)
            r = batch["r"].to(device)
            mask = batch["mask"].to(device)

            optimizer.zero_grad()
            y_hat = model(q, c, r)
            targets = r[:, 1:].float()

            loss = criterion(y_hat[mask], targets[mask])
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()
            train_losses.append(loss.item())

        avg_loss = float(np.mean(train_losses))
        val_auc, val_acc, val_ece, val_brier = evaluate_model(model, val_loader)
        duration = time.time() - ep_start

        history.append({
            "epoch": epoch,
            "train_loss": round(avg_loss, 4),
            "val_auc": round(val_auc, 4),
            "val_acc": round(val_acc, 4),
            "duration_sec": round(duration, 1),
        })

        print(f"[Epoch {epoch:02d}/{EPOCHS:02d}] Loss: {avg_loss:.4f} | Val AUC: {val_auc:.4f} | Val ACC: {val_acc*100:.2f}% | Time: {duration:.1f}s")

        if val_auc > best_val_auc:
            best_val_auc = val_auc
            best_epoch = epoch
            patience_cnt = 0
            torch.save({
                "model_state_dict": model.state_dict(),
                "epoch": epoch,
                "val_auc": val_auc,
                "val_acc": val_acc,
                "num_q": NUM_Q,
                "num_c": NUM_C,
            }, checkpoint_path)
            print(f"  * New best validation AUC: {val_auc:.4f} (Saved checkpoint)")
        else:
            patience_cnt += 1
            if patience_cnt >= patience:
                print(f"  * Early stopping triggered after {patience} epochs.")
                break

    total_time = time.time() - start_time
    print(f"\nDKT Training Finished in {total_time:.1f}s! Best Epoch: {best_epoch} with Val AUC: {best_val_auc:.4f}")

    # Final test evaluation with best checkpoint
    ckpt = torch.load(checkpoint_path, map_location=device)
    model.load_state_dict(ckpt["model_state_dict"])
    test_auc, test_acc, test_ece, test_brier = evaluate_model(model, test_loader)

    print("\n" + "=" * 65)
    print("FINAL TEST EVALUATION: DKT BASELINE")
    print(f"  * Test AUC   : {test_auc:.4f}")
    print(f"  * Test ACC   : {test_acc:.4f} ({test_acc*100:.2f}%)")
    print(f"  * Test ECE   : {test_ece:.4f}")
    print(f"  * Test Brier : {test_brier:.4f}")
    print("=" * 65)

    results = {
        "model_name": "DKT (Deep Knowledge Tracing - LSTM Baseline)",
        "trainable_parameters": total_params,
        "best_epoch": best_epoch,
        "best_val_auc": round(best_val_auc, 4),
        "test_auc": round(test_auc, 4),
        "test_acc": round(test_acc, 4),
        "test_ece": round(test_ece, 4),
        "test_brier": round(test_brier, 4),
        "total_training_time_sec": round(total_time, 1),
        "history": history,
        "checkpoint_path": checkpoint_path,
    }

    results_file = os.path.join(RESULTS_DIR, "dkt_results.json")
    with open(results_file, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=4)
    print(f"Results saved to: {results_file}")

if __name__ == "__main__":
    main()
