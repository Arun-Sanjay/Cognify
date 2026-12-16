"""
Selective Prediction & Uncertainty Evaluation + Presentation Plot Generator
Compares Cognify KT Models (AKT, DKT) against:
  Mitton et al. (2026), "Knowing When to Defer: Selective Prediction for Responsible Knowledge Tracing"
  (arXiv:2509.21514v4)

Generates 6 high-resolution (300 DPI) presentation-ready figures in:
  kt_model/results/presentation_plots/
and saves exact summary metrics to:
  kt_model/results/paper_comparison_summary.json
"""
import os
import sys
import json
import csv
import time
import argparse
import numpy as np

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import PercentFormatter, MultipleLocator, FuncFormatter
from matplotlib.gridspec import GridSpec

# -----------------------------------------------------------------------------
# Paths & Setup
# -----------------------------------------------------------------------------
HERE = os.path.dirname(os.path.abspath(__file__))
KT_MODEL_DIR = os.path.dirname(HERE)
DATA_DIR = os.path.join(KT_MODEL_DIR, "data", "synthetic")
MODELS_DIR = os.path.join(KT_MODEL_DIR, "models")
RESULTS_DIR = os.path.join(KT_MODEL_DIR, "results")
PLOTS_DIR = os.path.join(RESULTS_DIR, "presentation_plots")
os.makedirs(PLOTS_DIR, exist_ok=True)

np.random.seed(42)

# -----------------------------------------------------------------------------
# Paper Reference Numbers (Mitton et al., 2026 - Eedi Dataset, Table 6 & Sec 4.3)
# -----------------------------------------------------------------------------
PAPER_REF = {
    "AKT": {"acc": 0.7244, "auc": 0.7643, "f1": 0.5542},
    "DKT": {"acc": 0.7220, "auc": 0.7675, "f1": 0.5398},
    "SAKT": {"acc": 0.7227, "auc": 0.7620, "f1": 0.5396},
    # Reported lifts at c=0.80 (20% deferred) across architectures:
    "lift80_acc_pp": (2.3, 3.0),
    "lift80_auc_pp": (1.9, 2.4),
    "lift80_f1_pp": (1.4, 4.3),
    "error_ratio_80": (1.45, 1.60),
}

# Global Matplotlib Styling (Clean Academic / Presentation Theme)
plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 11,
    "axes.titlesize": 12.5,
    "axes.titleweight": "bold",
    "axes.labelsize": 11,
    "axes.labelweight": "medium",
    "legend.fontsize": 9.8,
    "xtick.labelsize": 10,
    "ytick.labelsize": 10,
    "axes.grid": True,
    "grid.alpha": 0.35,
    "grid.linestyle": "--",
    "figure.facecolor": "white",
    "axes.facecolor": "white",
    "savefig.dpi": 300,
    "savefig.bbox": "tight",
})

COLORS = {
    "AKT": "#1f77b4",       # blue (matches paper)
    "DKT": "#2ca02c",       # green (matches paper)
    "PAPER_AKT": "#ff7f0e", # orange
    "PAPER_DKT": "#9467bd", # purple
    "CORRECT": "#4c78a8",
    "WRONG": "#e45756",
}


def style_bar_axis(ax, y_major, y_minor=None):
    """Apply clean publication styling to bar axes so values are easy to read off gridlines."""
    ax.set_axisbelow(True)
    ax.grid(False)
    ax.yaxis.set_major_locator(MultipleLocator(y_major))
    ax.yaxis.grid(True, which="major", linestyle="--", alpha=0.45, color="#999999", linewidth=0.8)
    if y_minor is not None:
        ax.yaxis.set_minor_locator(MultipleLocator(y_minor))
        ax.yaxis.grid(True, which="minor", linestyle=":", alpha=0.25, color="#bbbbbb", linewidth=0.6)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_color("#444444")
    ax.spines["bottom"].set_color("#444444")

# -----------------------------------------------------------------------------
# 1. Load Test Dataset & Metadata
# -----------------------------------------------------------------------------
with open(os.path.join(DATA_DIR, "keyid2idx.json"), "r", encoding="utf-8") as f:
    keyid2idx = json.load(f)

q2idx = keyid2idx["questions"]
c2idx = keyid2idx["concepts"]
NUM_Q = len(q2idx)
NUM_C = len(c2idx)


def load_test_sequences(csv_path, maxlen=120):
    sequences = []
    with open(csv_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for idx, row in enumerate(reader):
            qs = [q2idx.get(str(x.strip()), 0) for x in row["questions"].split(",") if x.strip()]
            cs = [c2idx.get(x.strip(), 0) for x in row["concepts"].split(",") if x.strip()]
            rs = [int(x.strip()) for x in row["responses"].split(",") if x.strip()]
            n = min(len(qs), len(cs), len(rs), maxlen)
            if n >= 3:
                sequences.append({"uid_idx": idx, "q": qs[:n], "c": cs[:n], "r": rs[:n]})
    return sequences


def load_eval_helpers():
    import torch
    from torch.utils.data import Dataset, DataLoader

    sys.path.insert(0, HERE)
    from train_akt import AKT, compute_roc_auc, compute_accuracy, compute_ece, compute_brier
    from train_dkt import DKT

    torch.manual_seed(42)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    class EvalDataset(Dataset):
        def __init__(self, sequences):
            self.sequences = sequences

        def __len__(self):
            return len(self.sequences)

        def __getitem__(self, idx):
            item = self.sequences[idx]
            return {
                "uid_idx": item["uid_idx"],
                "q": torch.tensor(item["q"], dtype=torch.long),
                "c": torch.tensor(item["c"], dtype=torch.long),
                "r": torch.tensor(item["r"], dtype=torch.long),
                "len": len(item["q"]),
            }

    def collate_eval(batch):
        max_len = max(item["len"] for item in batch)
        bsz = len(batch)
        q = torch.zeros(bsz, max_len, dtype=torch.long)
        c = torch.zeros(bsz, max_len, dtype=torch.long)
        r = torch.zeros(bsz, max_len, dtype=torch.long)
        mask = torch.zeros(bsz, max_len - 1, dtype=torch.bool)
        uid_idx = torch.zeros(bsz, dtype=torch.long)

        for i, item in enumerate(batch):
            l = item["len"]
            q[i, :l] = item["q"]
            c[i, :l] = item["c"]
            r[i, :l] = item["r"]
            mask[i, :l - 1] = True
            uid_idx[i] = item["uid_idx"]

        return {"uid_idx": uid_idx, "q": q, "c": c, "r": r, "mask": mask}

    return {
        "torch": torch,
        "DataLoader": DataLoader,
        "device": device,
        "AKT": AKT,
        "DKT": DKT,
        "EvalDataset": EvalDataset,
        "collate_eval": collate_eval,
        "compute_roc_auc": compute_roc_auc,
        "compute_accuracy": compute_accuracy,
        "compute_ece": compute_ece,
        "compute_brier": compute_brier,
    }


# -----------------------------------------------------------------------------
# 2. Metrics Helpers
# -----------------------------------------------------------------------------
def binary_entropy(p):
    p = np.clip(p, 1e-7, 1.0 - 1e-7)
    return -(p * np.log(p) + (1.0 - p) * np.log(1.0 - p))


def compute_f1(y_true, y_score, threshold=0.5):
    y_true = np.asarray(y_true, dtype=int)
    preds = (np.asarray(y_score) >= threshold).astype(int)
    tp = int(np.sum((preds == 1) & (y_true == 1)))
    fp = int(np.sum((preds == 1) & (y_true == 0)))
    fn = int(np.sum((preds == 0) & (y_true == 1)))
    denom = 2 * tp + fp + fn
    return float(2 * tp / denom) if denom > 0 else 0.0


def selective_curve(y_true, p_mean, uncertainty, coverages, compute_accuracy_fn, compute_roc_auc_fn):
    order = np.argsort(uncertainty, kind="mergesort")  # ascending uncertainty = most confident first
    y_s = y_true[order]
    p_s = p_mean[order]
    n = len(y_s)

    accs, aucs, f1s = [], [], []
    for cov in coverages:
        k = max(1, int(round(cov * n)))
        yk = y_s[:k]
        pk = p_s[:k]
        accs.append(compute_accuracy_fn(yk, pk, threshold=0.5))
        aucs.append(compute_roc_auc_fn(yk, pk))
        f1s.append(compute_f1(yk, pk, threshold=0.5))
    return np.array(accs), np.array(aucs), np.array(f1s)


# -----------------------------------------------------------------------------
# 3. MC-Dropout Inference Engine
# -----------------------------------------------------------------------------
def run_mc_dropout(model, loader, torch_mod, device, n_passes=30, name="Model"):
    t0 = time.time()
    print(f"Running MC-Dropout ({n_passes} stochastic passes) for {name}...")
    model.train()  # keep dropout active!

    all_y = []
    all_p_mean = []
    all_var = []
    all_std = []
    all_entropy = []
    all_bald = []
    all_q = []
    all_uid = []
    all_pos = []

    with torch_mod.no_grad():
        for b_idx, batch in enumerate(loader):
            q = batch["q"].to(device)
            c = batch["c"].to(device)
            r = batch["r"].to(device)
            mask = batch["mask"].to(device)  # [B, T-1]
            uid = batch["uid_idx"]           # [B]

            bsz, pred_len = mask.shape
            # Accumulate online mean, M2 (variance), and mean sample entropy
            p_sum = torch_mod.zeros(bsz, pred_len, device=device)
            p_sq_sum = torch_mod.zeros(bsz, pred_len, device=device)
            ent_sum = torch_mod.zeros(bsz, pred_len, device=device)

            for _ in range(n_passes):
                p = model(q, c, r).clamp(1e-7, 1.0 - 1e-7)
                p_sum += p
                p_sq_sum += p * p
                ent_sum += -(p * torch_mod.log(p) + (1.0 - p) * torch_mod.log(1.0 - p))

            p_mean = p_sum / n_passes
            p_var = (p_sq_sum / n_passes - p_mean * p_mean).clamp(min=0.0)
            p_std = torch_mod.sqrt(p_var)

            p_m_clamped = p_mean.clamp(1e-7, 1.0 - 1e-7)
            total_ent = -(p_m_clamped * torch_mod.log(p_m_clamped) + (1.0 - p_m_clamped) * torch_mod.log(1.0 - p_m_clamped))
            aleatoric_ent = ent_sum / n_passes
            bald = (total_ent - aleatoric_ent).clamp(min=0.0)

            targets = r[:, 1:]
            target_q = q[:, 1:]
            pos_grid = torch_mod.arange(2, pred_len + 2, device=device).unsqueeze(0).expand(bsz, pred_len)
            uid_grid = uid.to(device).unsqueeze(1).expand(bsz, pred_len)

            m_cpu = mask.cpu().numpy()
            all_y.append(targets.cpu().numpy()[m_cpu])
            all_p_mean.append(p_mean.cpu().numpy()[m_cpu])
            all_var.append(p_var.cpu().numpy()[m_cpu])
            all_std.append(p_std.cpu().numpy()[m_cpu])
            all_entropy.append(total_ent.cpu().numpy()[m_cpu])
            all_bald.append(bald.cpu().numpy()[m_cpu])
            all_q.append(target_q.cpu().numpy()[m_cpu])
            all_uid.append(uid_grid.cpu().numpy()[m_cpu])
            all_pos.append(pos_grid.cpu().numpy()[m_cpu])

    data = {
        "y": np.concatenate(all_y).astype(int),
        "p_mean": np.concatenate(all_p_mean).astype(np.float64),
        "mc_var": np.concatenate(all_var).astype(np.float64),
        "mc_std": np.concatenate(all_std).astype(np.float64),
        "entropy": np.concatenate(all_entropy).astype(np.float64),
        "bald": np.concatenate(all_bald).astype(np.float64),
        "q": np.concatenate(all_q).astype(int),
        "uid": np.concatenate(all_uid).astype(int),
        "pos": np.concatenate(all_pos).astype(int),
    }
    data["margin_unc"] = 1.0 - 2.0 * np.abs(data["p_mean"] - 0.5)
    print(f"  [{name}] Done in {time.time() - t0:.1f}s ({len(data['y']):,} target predictions)")
    return data


# -----------------------------------------------------------------------------
# 4. Plotting Functions
# -----------------------------------------------------------------------------
def plot_fig1_selective_prediction(results_by_model, coverages, out_path):
    """Paper Figure 1 equivalent: Accuracy, AUC, F1 vs Coverage (MC-Dropout Variance)."""
    fig, axes = plt.subplots(1, 3, figsize=(15.5, 4.8))
    metrics = [
        ("acc", "Accuracy", "Accuracy vs. Coverage"),
        ("auc", "ROC AUC", "AUC vs. Coverage"),
        ("f1",  "F1 Score", "F1 Score vs. Coverage"),
    ]

    for ax, (m_key, ylabel, title) in zip(axes, metrics):
        for m_name in ["AKT", "DKT"]:
            vals = results_by_model[m_name]["curves_var"][m_key]
            ax.plot(
                coverages, vals, marker="o", markersize=4.8, linewidth=2.2,
                color=COLORS[m_name], label=f"Cognify {m_name} (Synthetic 1.49M)"
            )

        # Paper baseline reference lines at c=1.0
        p_akt = PAPER_REF["AKT"][m_key]
        ax.axhline(p_akt, color=COLORS["PAPER_AKT"], linestyle=":", linewidth=1.8,
                   label=f"Mitton et al. AKT @100% ({p_akt:.3f})")

        ax.axvline(0.80, color="#666666", linestyle="--", linewidth=1.2, alpha=0.8,
                   label="Operating Point (80% Coverage)")
        ax.spines["top"].set_visible(False)
        ax.spines["right"].set_visible(False)
        ax.set_title(title)
        ax.set_xlabel("Coverage (fraction kept)")
        ax.set_ylabel(ylabel)
        ax.set_xlim(0.48, 1.02)
        ax.set_xticks([0.5, 0.6, 0.7, 0.8, 0.9, 1.0])

    handles, _ = axes[0].get_legend_handles_labels()
    clean_labels = [
        "Cognify AKT (MC-Dropout Var)",
        "Cognify DKT (MC-Dropout Var)",
        "Mitton et al. (2026) AKT Baseline @100%",
        "Operating Point (80% Coverage)",
    ]
    fig.legend(handles, clean_labels, loc="lower center", ncol=4, bbox_to_anchor=(0.5, -0.06), frameon=True)
    fig.suptitle("Figure 1: Selective Prediction with MC-Dropout Variance (Cognify vs. Mitton et al., 2026)",
                 fontsize=13.5, fontweight="bold", y=1.02)
    plt.tight_layout()
    plt.savefig(out_path)
    plt.close()


def render_fig2_from_stats(fairness_stats, targeting_stats, out_path):
    """Render Figure 2 cleanly with no bar-top text and high-legibility gridlines & units."""
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.8, 5.2))
    width = 0.34
    gap = 0.03
    x = np.arange(4)

    for i, m_name in enumerate(["AKT", "DKT"]):
        offset = -(width / 2 + gap / 2) if i == 0 else (width / 2 + gap / 2)
        ax1.bar(
            x + offset,
            fairness_stats[m_name],
            width,
            color=COLORS[m_name],
            edgecolor="white",
            linewidth=0.9,
            label=f"Cognify {m_name}",
            alpha=0.93,
            zorder=3,
        )
        ax2.bar(
            x + offset,
            targeting_stats[m_name],
            width,
            color=COLORS[m_name],
            edgecolor="white",
            linewidth=0.9,
            label=f"Cognify {m_name}",
            alpha=0.93,
            zorder=3,
        )

    # Panel (a): Fairness
    style_bar_axis(ax1, y_major=0.05, y_minor=0.025)
    ax1.axhline(0.20, color="#444444", linestyle="--", linewidth=1.4, label="Uniform abstention (20%)", zorder=4)
    ax1.set_xticks(x)
    ax1.set_xticklabels(["Q1\n(Weakest)", "Q2\n(Below Avg)", "Q3\n(Above Avg)", "Q4\n(Strongest)"])
    ax1.set_xlabel("Student-Ability Quartile")
    ax1.set_ylabel("Abstention Rate (%)")
    ax1.yaxis.set_major_formatter(PercentFormatter(xmax=1.0, decimals=0))
    ax1.set_ylim(0.0, 0.35)
    ax1.set_title("(a) Fairness: Abstention Rate by Student Ability", pad=10)
    ax1.legend(loc="upper right", frameon=True, framealpha=0.95, edgecolor="#cccccc")

    # Panel (b): Difficulty-Stratified Targeting
    style_bar_axis(ax2, y_major=0.5, y_minor=0.25)
    ax2.axhline(1.0, color="#444444", linestyle="--", linewidth=1.4, label="No-targeting baseline (1.0×)", zorder=4)
    ax2.set_xticks(x)
    ax2.set_xticklabels(["Q1\n(Hardest)", "Q2\n(Hard)", "Q3\n(Moderate)", "Q4\n(Easiest)"])
    ax2.set_xlabel("Question-Difficulty Quartile")
    ax2.set_ylabel("Error Ratio (Abstained Error / Kept Error)")
    ax2.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:.1f}×"))
    ax2.set_ylim(0.0, 3.6)
    ax2.set_title("(b) Targeting: Error Ratio by Question Difficulty", pad=10)
    ax2.legend(loc="upper left", frameon=True, framealpha=0.95, edgecolor="#cccccc")

    fig.suptitle(
        "Figure 2: Selective Prediction at 80% Coverage — Fairness & Difficulty-Stratified Targeting",
        fontsize=13.5,
        fontweight="bold",
        y=1.01,
    )
    plt.tight_layout(w_pad=3.0)
    plt.savefig(out_path)
    plt.close()


def plot_fig2_fairness_and_targeting(mc_data, out_path):
    """Paper Figure 2 equivalent: (a) Abstention by Student-Ability Quartile, (b) Error Ratio by Question-Difficulty Quartile."""
    # Compute student ability (per-student empirical accuracy) and question difficulty (per-question error rate)
    ref = mc_data["AKT"]
    student_ids = ref["uid"]
    max_uid = int(student_ids.max()) + 1
    s_sum = np.bincount(student_ids, weights=ref["y"], minlength=max_uid)
    s_cnt = np.maximum(np.bincount(student_ids, minlength=max_uid), 1)
    s_acc = s_sum / s_cnt
    uniq_uids = np.unique(student_ids)
    s_q_edges = np.quantile(s_acc[uniq_uids], [0.25, 0.50, 0.75])
    student_quartile_map = np.digitize(s_acc, s_q_edges)  # 0=Q1 weakest .. 3=Q4 strongest

    q_ids = ref["q"]
    q_sum = np.bincount(q_ids, weights=ref["y"], minlength=NUM_Q)
    q_cnt = np.maximum(np.bincount(q_ids, minlength=NUM_Q), 1)
    q_err_rate = 1.0 - (q_sum / q_cnt)
    q_edges = np.quantile(q_err_rate, [0.25, 0.50, 0.75])
    q_quartile_map = 3 - np.digitize(q_err_rate, q_edges)  # 0=Q1 hardest .. 3=Q4 easiest

    fairness_stats = {}
    targeting_stats = {}

    for m_name in ["AKT", "DKT"]:
        d = mc_data[m_name]
        thresh = np.quantile(d["mc_var"], 0.80)
        abstained = d["mc_var"] > thresh
        wrong = ((d["p_mean"] >= 0.5).astype(int) != d["y"])

        s_q = student_quartile_map[d["uid"]]
        fairness_stats[m_name] = [float(abstained[s_q == qk].mean()) for qk in range(4)]

        q_q = q_quartile_map[d["q"]]
        err_ratios = []
        for qk in range(4):
            mask_q = (q_q == qk)
            err_ab = wrong[mask_q & abstained].mean() if np.any(mask_q & abstained) else 0.0
            err_kp = wrong[mask_q & (~abstained)].mean() if np.any(mask_q & (~abstained)) else 1e-6
            err_ratios.append(float(err_ab / max(err_kp, 1e-6)))
        targeting_stats[m_name] = err_ratios

    render_fig2_from_stats(fairness_stats, targeting_stats, out_path)
    return fairness_stats, targeting_stats


def plot_fig3_signal_comparison(mc_data, coverages, out_path, compute_accuracy_fn, compute_roc_auc_fn):
    """Paper Figure 3 equivalent: MC-Dropout Variance vs Entropy vs BALD vs Margin Ambiguity (AUC vs Coverage)."""
    fig, axes = plt.subplots(1, 2, figsize=(13.5, 4.8))
    signals = [
        ("mc_var",     "MC-Dropout Variance",         "#2ca02c", "o", "-"),
        ("bald",       "BALD Epistemic Uncertainty",  "#d62728", "s", "-."),
        ("entropy",    "MC-Dropout Total Entropy",    "#1f77b4", "^", "-"),
        ("margin_unc", "Confidence Ambiguity (1-2|p-0.5|)", "#9467bd", "d", "--"),
    ]

    signal_summary = {}
    for ax, m_name in zip(axes, ["AKT", "DKT"]):
        d = mc_data[m_name]
        signal_summary[m_name] = {}
        for s_key, s_label, s_col, s_mark, s_ls in signals:
            _, aucs, _ = selective_curve(d["y"], d["p_mean"], d[s_key], coverages, compute_accuracy_fn, compute_roc_auc_fn)
            idx80 = int(np.argmin(np.abs(coverages - 0.80)))
            lift80 = (aucs[idx80] - aucs[-1]) * 100.0
            signal_summary[m_name][s_key] = round(float(lift80), 3)
            ax.plot(coverages, aucs, color=s_col, marker=s_mark, linestyle=s_ls,
                    markersize=4.5, linewidth=2.0, label=f"{s_label} (+{lift80:.2f}pp @80%)")

        ax.axvline(0.80, color="gray", linestyle=":", linewidth=1.2)
        ax.set_title(f"{m_name}: Uncertainty Signal Comparison")
        ax.set_xlabel("Coverage (fraction kept)")
        ax.set_ylabel("ROC AUC")
        ax.set_xlim(0.48, 1.02)
        ax.legend(loc="lower left", fontsize=8.8)

    fig.suptitle("Figure 3: Comparison of Uncertainty Signals for Selective Prediction (AUC vs. Coverage)",
                 fontsize=13.5, fontweight="bold", y=1.02)
    plt.tight_layout()
    plt.savefig(out_path)
    plt.close()
    return signal_summary


def plot_fig4_entropy_correctness(mc_data, out_path):
    """Paper Figure 4 equivalent: Total Entropy Distribution for Correctly Classified vs Misclassified."""
    fig, axes = plt.subplots(1, 2, figsize=(13.5, 4.6))
    bins = np.linspace(0.0, 0.70, 36)

    for ax, m_name in zip(axes, ["AKT", "DKT"]):
        d = mc_data[m_name]
        correct = ((d["p_mean"] >= 0.5).astype(int) == d["y"])
        ent_c = d["entropy"][correct]
        ent_w = d["entropy"][~correct]

        ax.hist(ent_c, bins=bins, density=True, alpha=0.65, color=COLORS["CORRECT"],
                label=f"Correctly Classified (mean={ent_c.mean():.3f})")
        ax.hist(ent_w, bins=bins, density=True, alpha=0.65, color=COLORS["WRONG"],
                label=f"Misclassified (mean={ent_w.mean():.3f})")
        ax.axvline(ent_c.mean(), color=COLORS["CORRECT"], linestyle="--", linewidth=1.6)
        ax.axvline(ent_w.mean(), color=COLORS["WRONG"], linestyle="--", linewidth=1.6)
        ax.set_title(f"Predictive Entropy Distribution — {m_name}")
        ax.set_xlabel("Predictive Total Entropy (nats)")
        ax.set_ylabel("Density")
        ax.legend(loc="upper left", fontsize=9.5)

    fig.suptitle("Figure 4: Misclassified Predictions Concentrate at Higher Predictive Entropy",
                 fontsize=13.5, fontweight="bold", y=1.02)
    plt.tight_layout()
    plt.savefig(out_path)
    plt.close()


def plot_fig5_trajectory(mc_data, out_path):
    """Paper Figures 7 & 8 equivalent: Mean Entropy & Mean MC Std Dev vs Question Position."""
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.5, 4.6))
    max_pos = 75  # majority of sequences cover steps 2..75

    for m_name in ["AKT", "DKT"]:
        d = mc_data[m_name]
        positions = np.arange(2, max_pos + 1)
        mean_ent = []
        mean_std = []
        valid_pos = []
        for p in positions:
            mask = (d["pos"] == p)
            if mask.sum() >= 100:
                valid_pos.append(p)
                mean_ent.append(d["entropy"][mask].mean())
                mean_std.append(d["mc_std"][mask].mean())

        ax1.plot(valid_pos, mean_ent, linewidth=2.0, color=COLORS[m_name], label=m_name)
        ax2.plot(valid_pos, mean_std, linewidth=2.0, color=COLORS[m_name], label=m_name)

    ax1.set_title("Mean Total Predictive Entropy vs. Question Position")
    ax1.set_xlabel("Question Position in Sequence")
    ax1.set_ylabel("Mean Total Entropy (nats)")
    ax1.legend()

    ax2.set_title("Mean MC-Dropout Std Dev vs. Question Position")
    ax2.set_xlabel("Question Position in Sequence")
    ax2.set_ylabel("Mean Std Dev across MC Samples")
    ax2.legend()

    fig.suptitle("Figure 5: Uncertainty Trajectory as Student History Accumulates (AKT vs. DKT)",
                 fontsize=13.5, fontweight="bold", y=1.02)
    plt.tight_layout()
    plt.savefig(out_path)
    plt.close()


def plot_fig6_paper_comparison_summary(summary, out_path):
    """Hero comparison slide: Cognify (1.49M Synthetic) vs Mitton et al. (2026, Eedi 1.35M).
    Clean 3-panel layout with separate unambiguous units and zero text on top of bars.
    """
    fig = plt.figure(figsize=(16.5, 5.6))
    gs = GridSpec(1, 3, width_ratios=[1.35, 1.15, 0.65], wspace=0.28, figure=fig)
    ax1 = fig.add_subplot(gs[0, 0])
    ax2 = fig.add_subplot(gs[0, 1])
    ax3 = fig.add_subplot(gs[0, 2])

    # ------------------------------------------------------------------
    # Panel (a): Full-coverage baseline metrics (100% coverage)
    # ------------------------------------------------------------------
    metrics_labels = ["Accuracy", "ROC AUC", "F1 Score"]
    x1 = np.arange(len(metrics_labels))
    w1 = 0.18
    step1 = 0.195

    c_akt = [summary["AKT"]["full"]["acc"] * 100, summary["AKT"]["full"]["auc"] * 100, summary["AKT"]["full"]["f1"] * 100]
    c_dkt = [summary["DKT"]["full"]["acc"] * 100, summary["DKT"]["full"]["auc"] * 100, summary["DKT"]["full"]["f1"] * 100]
    p_akt = [PAPER_REF["AKT"]["acc"] * 100, PAPER_REF["AKT"]["auc"] * 100, PAPER_REF["AKT"]["f1"] * 100]
    p_dkt = [PAPER_REF["DKT"]["acc"] * 100, PAPER_REF["DKT"]["auc"] * 100, PAPER_REF["DKT"]["f1"] * 100]

    series_a = [
        (c_akt, "Cognify AKT (Ours)", COLORS["AKT"], None),
        (c_dkt, "Cognify DKT (Ours)", COLORS["DKT"], None),
        (p_akt, "Mitton et al. AKT (Eedi)", COLORS["PAPER_AKT"], "//"),
        (p_dkt, "Mitton et al. DKT (Eedi)", COLORS["PAPER_DKT"], "//"),
    ]
    for i, (vals, lbl, col, hatch) in enumerate(series_a):
        ax1.bar(
            x1 + (i - 1.5) * step1,
            vals,
            w1,
            label=lbl,
            color=col,
            edgecolor="white",
            linewidth=0.8,
            hatch=hatch,
            alpha=0.92,
            zorder=3,
        )

    style_bar_axis(ax1, y_major=5.0, y_minor=2.5)
    ax1.set_xticks(x1)
    ax1.set_xticklabels(metrics_labels)
    ax1.set_xlabel("Evaluation Metric")
    ax1.set_ylabel("Score (%)")
    ax1.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:.0f}%"))
    ax1.set_ylim(45, 95)
    ax1.set_title("(a) Baseline Performance (100% Coverage)", pad=10)
    ax1.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=2, frameon=True, edgecolor="#cccccc", fontsize=9.0)

    # ------------------------------------------------------------------
    # Panel (b): Selective Prediction Metric Lifts at 80% Coverage (pp)
    # ------------------------------------------------------------------
    lift_labels = ["Accuracy\nLift", "ROC AUC\nLift", "F1 Score\nLift"]
    x2 = np.arange(len(lift_labels))
    w2 = 0.24
    step2 = 0.26

    l_c_akt = [
        summary["AKT"]["lift80"]["acc_pp"],
        summary["AKT"]["lift80"]["auc_pp"],
        summary["AKT"]["lift80"]["f1_pp"],
    ]
    l_c_dkt = [
        summary["DKT"]["lift80"]["acc_pp"],
        summary["DKT"]["lift80"]["auc_pp"],
        summary["DKT"]["lift80"]["f1_pp"],
    ]
    paper_ranges = [
        PAPER_REF["lift80_acc_pp"],
        PAPER_REF["lift80_auc_pp"],
        PAPER_REF["lift80_f1_pp"],
    ]
    l_paper_mid = [float(np.mean(r)) for r in paper_ranges]
    l_paper_err = [float((r[1] - r[0]) / 2.0) for r in paper_ranges]

    ax2.bar(x2 - step2, l_c_akt, w2, label="Cognify AKT @80%", color=COLORS["AKT"],
            edgecolor="white", linewidth=0.8, alpha=0.92, zorder=3)
    ax2.bar(x2, l_c_dkt, w2, label="Cognify DKT @80%", color=COLORS["DKT"],
            edgecolor="white", linewidth=0.8, alpha=0.92, zorder=3)
    ax2.bar(
        x2 + step2,
        l_paper_mid,
        w2,
        yerr=l_paper_err,
        capsize=4,
        error_kw={"ecolor": "#444444", "elinewidth": 1.3, "capthick": 1.3, "zorder": 5},
        label="Mitton et al. @80% (Midpoint ± Range)",
        color=COLORS["PAPER_AKT"],
        edgecolor="white",
        linewidth=0.8,
        hatch="//",
        alpha=0.92,
        zorder=3,
    )

    style_bar_axis(ax2, y_major=0.5, y_minor=0.25)
    ax2.set_xticks(x2)
    ax2.set_xticklabels(lift_labels)
    ax2.set_xlabel("Performance Metric")
    ax2.set_ylabel("Improvement over 100% Coverage (pp)")
    ax2.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"+{v:.1f}"))
    ax2.set_ylim(0.0, 4.75)
    ax2.set_title("(b) Selective Lift at 80% Coverage", pad=10)
    ax2.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=1, frameon=True, edgecolor="#cccccc", fontsize=9.0)

    # ------------------------------------------------------------------
    # Panel (c): Error Targeting Ratio at 80% Coverage (×)
    # ------------------------------------------------------------------
    er_labels = ["Cognify\nAKT", "Cognify\nDKT", "Mitton et al.\n(Range)"]
    x3 = np.arange(3)
    er_vals = [
        summary["AKT"]["lift80"]["error_ratio"],
        summary["DKT"]["lift80"]["error_ratio"],
        float(np.mean(PAPER_REF["error_ratio_80"])),
    ]
    er_cols = [COLORS["AKT"], COLORS["DKT"], COLORS["PAPER_AKT"]]
    er_hatches = [None, None, "//"]
    er_yerr = [0.0, 0.0, float((PAPER_REF["error_ratio_80"][1] - PAPER_REF["error_ratio_80"][0]) / 2.0)]

    for i in range(3):
        ax3.bar(
            x3[i],
            er_vals[i],
            width=0.56,
            yerr=er_yerr[i] if er_yerr[i] > 0 else None,
            capsize=4 if er_yerr[i] > 0 else 0,
            error_kw={"ecolor": "#444444", "elinewidth": 1.3, "capthick": 1.3, "zorder": 5},
            color=er_cols[i],
            edgecolor="white",
            linewidth=0.8,
            hatch=er_hatches[i],
            alpha=0.92,
            zorder=3,
        )

    style_bar_axis(ax3, y_major=0.5, y_minor=0.25)
    ax3.axhline(1.0, color="#444444", linestyle="--", linewidth=1.3, label="No targeting (1.0×)", zorder=4)
    ax3.set_xticks(x3)
    ax3.set_xticklabels(er_labels)
    ax3.set_xlabel("Model / Benchmark")
    ax3.set_ylabel("Error Ratio (Deferred / Kept)")
    ax3.yaxis.set_major_formatter(FuncFormatter(lambda v, _: f"{v:.1f}×"))
    ax3.set_ylim(0.0, 2.65)
    ax3.set_title("(c) Error Targeting @80%", pad=10)
    ax3.legend(loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=1, frameon=True, edgecolor="#cccccc", fontsize=9.0)

    fig.suptitle(
        "Figure 6: Cognify KT vs. Mitton et al. (2026) — Baseline & Selective Prediction Summary",
        fontsize=14,
        fontweight="bold",
        y=1.01,
    )
    plt.subplots_adjust(bottom=0.26, top=0.88)
    plt.savefig(out_path)
    plt.close()


# -----------------------------------------------------------------------------
# 5. Main Execution
# -----------------------------------------------------------------------------
def main():
    parser = argparse.ArgumentParser(description="Selective prediction evaluation and presentation plot generator.")
    parser.add_argument(
        "--from-summary",
        action="store_true",
        help="Regenerate bar comparison figures (Fig 2 & Fig 6) directly from paper_comparison_summary.json without PyTorch.",
    )
    args = parser.parse_args()

    summary_path = os.path.join(RESULTS_DIR, "paper_comparison_summary.json")
    if args.from_summary:
        with open(summary_path, "r", encoding="utf-8") as f:
            summary = json.load(f)
        render_fig2_from_stats(
            summary["fairness_abstention_by_ability_quartile"],
            summary["targeting_error_ratio_by_difficulty_quartile"],
            os.path.join(PLOTS_DIR, "fig2_fairness_and_targeting.png"),
        )
        plot_fig6_paper_comparison_summary(
            summary,
            os.path.join(PLOTS_DIR, "fig6_paper_vs_cognify_summary.png"),
        )
        print(f"Regenerated Fig 2 and Fig 6 cleanly from {summary_path}")
        return

    env = load_eval_helpers()
    torch_mod = env["torch"]
    device = env["device"]

    print("=" * 70)
    print("Cognify vs. Mitton et al. (2026) — Selective Prediction Evaluation")
    print("=" * 70)

    test_seqs = load_test_sequences(os.path.join(DATA_DIR, "test.csv"), maxlen=120)
    test_loader = env["DataLoader"](
        env["EvalDataset"](test_seqs),
        batch_size=256,
        shuffle=False,
        collate_fn=env["collate_eval"],
    )
    print(f"Loaded {len(test_seqs):,} test students | Device: {device}")

    # Load AKT
    akt_ckpt = torch_mod.load(os.path.join(MODELS_DIR, "akt_flagship_best.pt"), map_location=device)
    akt_model = env["AKT"](num_q=NUM_Q, num_c=NUM_C, d_model=128, num_heads=4, dropout=0.2).to(device)
    akt_model.load_state_dict(akt_ckpt["model_state_dict"])

    # Load DKT
    dkt_ckpt = torch_mod.load(os.path.join(MODELS_DIR, "dkt_baseline_best.pt"), map_location=device)
    dkt_model = env["DKT"](num_q=NUM_Q, num_c=NUM_C, d_model=64, hidden_dim=64, num_layers=2, dropout=0.2).to(device)
    dkt_model.load_state_dict(dkt_ckpt["model_state_dict"])

    M_PASSES = 30
    mc_data = {
        "AKT": run_mc_dropout(akt_model, test_loader, torch_mod, device, n_passes=M_PASSES, name="AKT"),
        "DKT": run_mc_dropout(dkt_model, test_loader, torch_mod, device, n_passes=M_PASSES, name="DKT"),
    }

    coverages = np.linspace(0.50, 1.00, 11)
    idx80 = int(np.argmin(np.abs(coverages - 0.80)))

    results_by_model = {}
    summary = {"mc_passes": M_PASSES, "test_students": len(test_seqs), "paper_reference": PAPER_REF}

    for m_name in ["AKT", "DKT"]:
        d = mc_data[m_name]
        accs, aucs, f1s = selective_curve(
            d["y"], d["p_mean"], d["mc_var"], coverages, env["compute_accuracy"], env["compute_roc_auc"]
        )
        results_by_model[m_name] = {"curves_var": {"acc": accs, "auc": aucs, "f1": f1s}}

        # Error ratio at c=0.80
        thresh80 = np.quantile(d["mc_var"], 0.80)
        abstained = d["mc_var"] > thresh80
        wrong = ((d["p_mean"] >= 0.5).astype(int) != d["y"])
        err_ab = float(wrong[abstained].mean())
        err_kp = float(wrong[~abstained].mean())
        err_ratio = err_ab / max(err_kp, 1e-6)

        summary[m_name] = {
            "total_predictions": int(len(d["y"])),
            "full": {
                "acc": round(float(accs[-1]), 4),
                "auc": round(float(aucs[-1]), 4),
                "f1": round(float(f1s[-1]), 4),
                "ece": round(float(env["compute_ece"](d["y"], d["p_mean"])), 4),
                "brier": round(float(env["compute_brier"](d["y"], d["p_mean"])), 4),
            },
            "at_80_coverage": {
                "acc": round(float(accs[idx80]), 4),
                "auc": round(float(aucs[idx80]), 4),
                "f1": round(float(f1s[idx80]), 4),
            },
            "lift80": {
                "acc_pp": round(float((accs[idx80] - accs[-1]) * 100.0), 2),
                "auc_pp": round(float((aucs[idx80] - aucs[-1]) * 100.0), 2),
                "f1_pp": round(float((f1s[idx80] - f1s[-1]) * 100.0), 2),
                "error_rate_abstained": round(err_ab, 4),
                "error_rate_kept": round(err_kp, 4),
                "error_ratio": round(float(err_ratio), 2),
            },
        }

    # Generate all 6 figures
    print("\nGenerating presentation plots...")
    plot_fig1_selective_prediction(results_by_model, coverages, os.path.join(PLOTS_DIR, "fig1_selective_prediction_coverage.png"))
    fairness, targeting = plot_fig2_fairness_and_targeting(mc_data, os.path.join(PLOTS_DIR, "fig2_fairness_and_targeting.png"))
    signal_lifts = plot_fig3_signal_comparison(
        mc_data, coverages, os.path.join(PLOTS_DIR, "fig3_uncertainty_signals_comparison.png"),
        env["compute_accuracy"], env["compute_roc_auc"],
    )
    plot_fig4_entropy_correctness(mc_data, os.path.join(PLOTS_DIR, "fig4_entropy_by_correctness.png"))
    plot_fig5_trajectory(mc_data, os.path.join(PLOTS_DIR, "fig5_uncertainty_trajectory.png"))
    plot_fig6_paper_comparison_summary(summary, os.path.join(PLOTS_DIR, "fig6_paper_vs_cognify_summary.png"))

    summary["fairness_abstention_by_ability_quartile"] = fairness
    summary["targeting_error_ratio_by_difficulty_quartile"] = targeting
    summary["signal_auc_lift80_pp"] = signal_lifts

    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=4)

    print("\n" + "=" * 70)
    print("SUMMARY: Cognify Selective Prediction @ 80% Coverage (MC-Dropout Var)")
    print("=" * 70)
    for m_name in ["AKT", "DKT"]:
        s = summary[m_name]
        print(f"  {m_name}:")
        print(f"    Full (100%): Acc={s['full']['acc']*100:.2f}% | AUC={s['full']['auc']:.4f} | F1={s['full']['f1']*100:.2f}%")
        print(f"    Kept  (80%): Acc={s['at_80_coverage']['acc']*100:.2f}% (+{s['lift80']['acc_pp']:.2f}pp) | "
              f"AUC={s['at_80_coverage']['auc']:.4f} (+{s['lift80']['auc_pp']:.2f}pp) | "
              f"F1={s['at_80_coverage']['f1']*100:.2f}% (+{s['lift80']['f1_pp']:.2f}pp)")
        print(f"    Error Ratio (Deferred / Kept): {s['lift80']['error_ratio']:.2f}x "
              f"({s['lift80']['error_rate_abstained']*100:.1f}% vs {s['lift80']['error_rate_kept']*100:.1f}%)")
    print("=" * 70)
    print(f"All 6 plots saved to: {PLOTS_DIR}")
    print(f"Summary JSON saved to: {summary_path}")


if __name__ == "__main__":
    main()
