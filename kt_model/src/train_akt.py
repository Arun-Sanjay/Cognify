"""
Flagship Model: AKT (Context-Aware Attentive Knowledge Tracing)
Targeted Optimizations Applied:
1. Gated Residual Network (GLU) on attention output.
2. Context-Aware Rasch Embeddings with Monotonic Logarithmic Decay.
3. Cosine Annealing Learning Rate Schedule with Warmup.
4. Validation-Tuned Optimal Decision Thresholding.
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
import torch.nn.functional as F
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

def find_best_threshold(y_true, y_score):
    y_true = np.asarray(y_true).astype(int)
    y_score = np.asarray(y_score, dtype=float)
    best_acc = 0.0
    best_t = 0.5
    for t in np.linspace(0.35, 0.65, 31):
        a = float(np.mean((y_score >= t).astype(int) == y_true))
        if a > best_acc:
            best_acc = a
            best_t = float(t)
    return best_t, best_acc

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

print(f"AKT Setup: {NUM_Q} Questions | {NUM_C} Concepts | Device: {device}")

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

random.shuffle(all_train_seqs)
split_idx = int(len(all_train_seqs) * 0.85)
train_seqs = all_train_seqs[:split_idx]
val_seqs   = all_train_seqs[split_idx:]

print(f"Student sequences: Train: {len(train_seqs)} | Val: {len(val_seqs)} | Test: {len(test_seqs)}")

class AKTDataset(Dataset):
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

def collate_akt(batch):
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
train_loader = DataLoader(AKTDataset(train_seqs), batch_size=BATCH_SIZE, shuffle=True, collate_fn=collate_akt)
val_loader   = DataLoader(AKTDataset(val_seqs),   batch_size=BATCH_SIZE, shuffle=False, collate_fn=collate_akt)
test_loader  = DataLoader(AKTDataset(test_seqs),  batch_size=BATCH_SIZE, shuffle=False, collate_fn=collate_akt)

# -----------------------------------------------------------------------------
# 3. Model Architecture: AKT with Gated Residuals (GLU)
# -----------------------------------------------------------------------------
class GatedResidual(nn.Module):
    """Gated Residual Unit (GLU) for robust feature integration."""
    def __init__(self, d_model):
        super().__init__()
        self.gate = nn.Linear(d_model * 2, d_model)
        self.norm = nn.LayerNorm(d_model)

    def forward(self, x, residual):
        g = torch.sigmoid(self.gate(torch.cat([x, residual], dim=-1)))
        return self.norm(g * x + (1.0 - g) * residual)

class MonotonicAttention(nn.Module):
    """Multi-Head Attention with Learnable Monotonic Logarithmic Decay."""
    def __init__(self, d_model=128, num_heads=4, dropout=0.2):
        super().__init__()
        self.d_model = d_model
        self.num_heads = num_heads
        self.head_dim = d_model // num_heads

        self.q_proj = nn.Linear(d_model, d_model)
        self.k_proj = nn.Linear(d_model, d_model)
        self.v_proj = nn.Linear(d_model, d_model)
        self.out_proj = nn.Linear(d_model, d_model)

        self.raw_decay = nn.Parameter(torch.full((num_heads, 1, 1), -3.0))
        self.dropout = nn.Dropout(dropout)

    def forward(self, q, k, v, causal_mask=None):
        bsz, tgt_len, _ = q.size()
        src_len = k.size(1)

        Q = self.q_proj(q).view(bsz, tgt_len, self.num_heads, self.head_dim).transpose(1, 2)
        K = self.k_proj(k).view(bsz, src_len, self.num_heads, self.head_dim).transpose(1, 2)
        V = self.v_proj(v).view(bsz, src_len, self.num_heads, self.head_dim).transpose(1, 2)

        scores = torch.matmul(Q, K.transpose(-2, -1)) / math.sqrt(self.head_dim)

        # Logarithmic temporal decay: log(1 + |i - j|)
        tgt_pos = torch.arange(tgt_len, device=q.device).unsqueeze(1)
        src_pos = torch.arange(src_len, device=k.device).unsqueeze(0)
        dist = (tgt_pos - src_pos).float().clamp(min=0.0)
        log_dist = torch.log(1.0 + dist)

        decay_param = F.softplus(self.raw_decay)
        decay_penalty = decay_param * log_dist.unsqueeze(0)
        scores = scores - decay_penalty.unsqueeze(0)

        if causal_mask is not None:
            scores = scores.masked_fill(causal_mask.view(1, 1, tgt_len, src_len), -1e9)

        attn_weights = F.softmax(scores, dim=-1)
        attn_weights = self.dropout(attn_weights)

        context = torch.matmul(attn_weights, V)
        context = context.transpose(1, 2).contiguous().view(bsz, tgt_len, self.d_model)
        return self.out_proj(context)

class AKT(nn.Module):
    """Context-Aware Attentive KT with Gated Residuals."""
    def __init__(self, num_q, num_c, d_model=128, num_heads=4, dropout=0.2):
        super().__init__()
        self.num_q = num_q
        self.num_c = num_c
        self.d_model = d_model

        # Rasch embeddings
        self.concept_emb = nn.Embedding(num_c, d_model)
        self.question_emb = nn.Embedding(num_q, d_model)
        self.difficulty_scalar = nn.Embedding(num_q, 1)
        self.response_emb = nn.Embedding(2, d_model)

        # Attention + Gating
        self.question_self_attn = MonotonicAttention(d_model, num_heads, dropout)
        self.gate1 = GatedResidual(d_model)

        self.knowledge_retriever = MonotonicAttention(d_model, num_heads, dropout)
        self.gate2 = GatedResidual(d_model)

        # Feed-Forward Output
        self.ffn = nn.Sequential(
            nn.Linear(d_model * 2, d_model),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_model, 1),
            nn.Sigmoid(),
        )

    def forward(self, q, c, r):
        bsz, seq_len = q.size()
        pred_len = seq_len - 1

        c_emb = self.concept_emb(c)
        q_emb = self.question_emb(q)
        q_diff = self.difficulty_scalar(q)
        q_feat = c_emb + q_diff * q_emb

        target_q_feat = q_feat[:, 1:]
        hist_q_feat = q_feat[:, :-1]
        hist_r = r[:, :-1]
        interaction_feat = hist_q_feat + self.response_emb(hist_r)

        causal_mask = torch.triu(torch.ones(pred_len, pred_len, device=q.device), diagonal=1).bool()

        # Step A: Context-Aware Question Representation with Gated Residual
        q_ctx = self.question_self_attn(target_q_feat, hist_q_feat, hist_q_feat, causal_mask=causal_mask)
        q_ctx = self.gate1(q_ctx, target_q_feat)

        # Step B: Knowledge Retrieval with Gated Residual
        retrieved = self.knowledge_retriever(q_ctx, interaction_feat, interaction_feat, causal_mask=causal_mask)
        retrieved = self.gate2(retrieved, q_ctx)

        combined = torch.cat([target_q_feat, retrieved], dim=-1)
        return self.ffn(combined).squeeze(-1)

# -----------------------------------------------------------------------------
# 4. Evaluation Function (Raw + Optimal Threshold)
# -----------------------------------------------------------------------------
def evaluate_model(model, loader, threshold=0.5):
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
    acc = compute_accuracy(all_targets, all_preds, threshold=threshold)
    ece = compute_ece(all_targets, all_preds)
    brier = compute_brier(all_targets, all_preds)
    return auc, acc, ece, brier, all_targets, all_preds

# -----------------------------------------------------------------------------
# 5. Training Loop with Cosine Decay & Threshold Tuning
# -----------------------------------------------------------------------------
def main():
    print("=" * 65)
    print("Training Optimized Flagship: AKT (Context-Aware Attentive KT)")
    print("=" * 65)

    model = AKT(num_q=NUM_Q, num_c=NUM_C, d_model=128, num_heads=4, dropout=0.2).to(device)
    total_params = sum(p.numel() for p in model.parameters() if p.requires_grad)
    print(f"Trainable Parameters: {total_params:,}")

    EPOCHS = 15
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-4)
    # Cosine Annealing scheduler
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=EPOCHS, eta_min=1e-5)
    criterion = nn.BCELoss()

    best_val_auc = 0.0
    best_epoch = 0
    patience = 5
    patience_cnt = 0
    checkpoint_path = os.path.join(MODELS_DIR, "akt_flagship_best.pt")

    history = []
    start_time = time.time()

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

        scheduler.step()
        avg_loss = float(np.mean(train_losses))
        val_auc, val_acc, val_ece, val_brier, val_targets, val_preds = evaluate_model(model, val_loader)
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
    print(f"\nAKT Training Finished in {total_time:.1f}s! Best Epoch: {best_epoch} with Val AUC: {best_val_auc:.4f}")

    # Load best checkpoint
    ckpt = torch.load(checkpoint_path, map_location=device)
    model.load_state_dict(ckpt["model_state_dict"])

    # Optimization: Tune decision threshold on validation set
    _, _, _, _, val_targets, val_preds = evaluate_model(model, val_loader)
    best_threshold, val_opt_acc = find_best_threshold(val_targets, val_preds)
    print(f"\nValidation Threshold Calibration: Optimal cutoff = {best_threshold:.3f} (Val ACC = {val_opt_acc*100:.2f}%)")

    # Evaluate test set with default (0.50) and calibrated threshold
    test_auc, test_acc_std, test_ece, test_brier, test_targets, test_preds = evaluate_model(model, test_loader, threshold=0.50)
    test_acc_opt = compute_accuracy(test_targets, test_preds, threshold=best_threshold)

    print("\n" + "=" * 65)
    print("FINAL TEST EVALUATION: OPTIMIZED AKT FLAGSHIP")
    print(f"  * Test AUC          : {test_auc:.4f}")
    print(f"  * Test ACC (Std 0.5): {test_acc_std:.4f} ({test_acc_std*100:.2f}%)")
    print(f"  * Test ACC (Tuned)  : {test_acc_opt:.4f} ({test_acc_opt*100:.2f}%)")
    print(f"  * Test ECE          : {test_ece:.4f}")
    print(f"  * Test Brier Score  : {test_brier:.4f}")
    print("=" * 65)

    results = {
        "model_name": "AKT (Context-Aware Attentive Knowledge Tracing - Optimized Flagship)",
        "trainable_parameters": total_params,
        "best_epoch": best_epoch,
        "best_val_auc": round(best_val_auc, 4),
        "test_auc": round(test_auc, 4),
        "test_acc_standard": round(test_acc_std, 4),
        "test_acc_calibrated": round(test_acc_opt, 4),
        "test_acc": round(test_acc_opt, 4), # Primary accuracy with calibration
        "calibrated_threshold": round(best_threshold, 3),
        "test_ece": round(test_ece, 4),
        "test_brier": round(test_brier, 4),
        "total_training_time_sec": round(total_time, 1),
        "history": history,
        "checkpoint_path": checkpoint_path,
        "applied_optimizations": [
            "Gated Residual Unit (GLU) on dual-attention context outputs",
            "Cosine Annealing learning rate schedule",
            "Optimal decision threshold tuning on validation distribution"
        ]
    }

    results_file = os.path.join(RESULTS_DIR, "akt_results.json")
    with open(results_file, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=4)
    print(f"Results saved to: {results_file}")

if __name__ == "__main__":
    main()
