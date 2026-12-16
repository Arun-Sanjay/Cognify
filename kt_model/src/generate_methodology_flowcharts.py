"""
Generate two high-resolution (300 DPI) presentation-ready methodology flowcharts:
  1. kt_model/results/presentation_plots/flowchart1_kt_model_methodology.png
     Detailed, stage-by-stage Knowledge Tracing (AKT + DKT) & MC-Dropout Selective Prediction methodology.
  2. kt_model/results/presentation_plots/flowchart2_cognify_system_architecture.png
     End-to-end Cognify Platform Architecture (with KT Model kept as a high-level black-box module).
"""
import os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch

HERE = os.path.dirname(os.path.abspath(__file__))
KT_MODEL_DIR = os.path.dirname(HERE)
PLOTS_DIR = os.path.join(KT_MODEL_DIR, "results", "presentation_plots")
os.makedirs(PLOTS_DIR, exist_ok=True)


def draw_box(
    ax,
    x,
    y,
    w,
    h,
    title,
    lines=None,
    facecolor="#FFFFFF",
    edgecolor="#2B547E",
    header_color=None,
    title_color="#102A43",
    body_color="#243B53",
    title_size=10.5,
    body_size=8.7,
    lw=1.6,
    rounding=0.18,
    zorder=3,
):
    """Draw a clean rounded card with optional colored header band and crisp text."""
    # Subtle drop shadow
    shadow = FancyBboxPatch(
        (x + 0.06, y - 0.06),
        w,
        h,
        boxstyle=f"round,pad=0.02,rounding_size={rounding}",
        facecolor="#00000014",
        edgecolor="none",
        zorder=zorder - 1,
    )
    ax.add_patch(shadow)

    box = FancyBboxPatch(
        (x, y),
        w,
        h,
        boxstyle=f"round,pad=0.02,rounding_size={rounding}",
        facecolor=facecolor,
        edgecolor=edgecolor,
        linewidth=lw,
        zorder=zorder,
    )
    ax.add_patch(box)

    if lines:
        if header_color:
            hdr_h = min(0.50, h * 0.30)
            hdr = FancyBboxPatch(
                (x, y + h - hdr_h),
                w,
                hdr_h,
                boxstyle=f"round,pad=0.02,rounding_size={rounding}",
                facecolor=header_color,
                edgecolor=edgecolor,
                linewidth=lw,
                zorder=zorder + 0.5,
            )
            ax.add_patch(hdr)
            ax.text(
                x + w / 2,
                y + h - hdr_h / 2,
                title,
                ha="center",
                va="center",
                fontsize=title_size,
                fontweight="bold",
                color="#FFFFFF",
                zorder=zorder + 1,
            )
            body_text = "\n".join(lines)
            ax.text(
                x + 0.16,
                y + (h - hdr_h) / 2,
                body_text,
                ha="left",
                va="center",
                fontsize=body_size,
                color=body_color,
                linespacing=1.35,
                zorder=zorder + 1,
            )
        else:
            ax.text(
                x + w / 2,
                y + h - 0.25,
                title,
                ha="center",
                va="top",
                fontsize=title_size,
                fontweight="bold",
                color=title_color,
                zorder=zorder + 1,
            )
            body_text = "\n".join(lines)
            ax.text(
                x + 0.16,
                y + (h - 0.36) / 2,
                body_text,
                ha="left",
                va="center",
                fontsize=body_size,
                color=body_color,
                linespacing=1.32,
                zorder=zorder + 1,
            )
    else:
        ax.text(
            x + w / 2,
            y + h / 2,
            title,
            ha="center",
            va="center",
            fontsize=title_size,
            fontweight="bold",
            color=title_color,
            linespacing=1.25,
            zorder=zorder + 1,
        )


def draw_group_container(ax, x, y, w, h, label, facecolor="#F7FAFC", edgecolor="#9FB3C8", label_color="#243B53"):
    """Draw a dashed stage/layer background container with a pill title."""
    rect = FancyBboxPatch(
        (x, y),
        w,
        h,
        boxstyle="round,pad=0.04,rounding_size=0.22",
        facecolor=facecolor,
        edgecolor=edgecolor,
        linewidth=1.4,
        linestyle="--",
        zorder=1,
    )
    ax.add_patch(rect)
    ax.text(
        x + 0.18,
        y + h - 0.14,
        label,
        ha="left",
        va="top",
        fontsize=9.8,
        fontweight="bold",
        color=label_color,
        zorder=2,
    )


def draw_arrow(ax, x1, y1, x2, y2, color="#334E68", lw=1.7, rad=0.0, label=None, label_pos=(0.5, 0.0), ls="-"):
    """Draw a crisp connector arrow with optional label."""
    arrow = FancyArrowPatch(
        (x1, y1),
        (x2, y2),
        arrowstyle="-|>,head_length=7,head_width=4.2",
        connectionstyle=f"arc3,rad={rad}",
        color=color,
        linewidth=lw,
        linestyle=ls,
        zorder=4,
    )
    ax.add_patch(arrow)
    if label:
        mx = x1 + (x2 - x1) * label_pos[0]
        my = y1 + (y2 - y1) * label_pos[0] + label_pos[1]
        ax.text(
            mx,
            my,
            label,
            ha="center",
            va="center",
            fontsize=8.3,
            fontweight="bold",
            color=color,
            bbox=dict(boxstyle="round,pad=0.18", fc="#FFFFFF", ec=color, lw=0.8, alpha=0.95),
            zorder=5,
        )


# =============================================================================
# FLOWCHART 1: Detailed KT Model & Selective Prediction Methodology
# =============================================================================
def generate_flowchart1_kt_model(out_path):
    fig, ax = plt.subplots(figsize=(16.5, 19.5))
    ax.set_xlim(0, 16.5)
    ax.set_ylim(0, 19.8)
    ax.axis("off")
    fig.patch.set_facecolor("white")

    # Title Banner
    ax.text(
        8.25, 19.45,
        "Cognify Knowledge Tracing (KT) & Selective Prediction Methodology",
        ha="center", va="center", fontsize=17.5, fontweight="bold", color="#102A43",
    )
    ax.text(
        8.25, 19.03,
        "End-to-End Pipeline: Spiral Curriculum Simulation → Context-Aware AKT (vs. DKT) → 30-Pass MC-Dropout → Selective Deferral",
        ha="center", va="center", fontsize=10.5, color="#486581",
    )

    # -------------------------------------------------------------------------
    # STAGE 1: Synthetic Spiral Curriculum Data Generation (y: 15.8 .. 18.65)
    # -------------------------------------------------------------------------
    draw_group_container(
        ax, 0.35, 15.80, 15.80, 2.85,
        "STAGE 1 — Synthetic Spiral Curriculum Dataset Generation  (generate_synthetic.py)",
        facecolor="#F0F7FF", edgecolor="#3B82F6", label_color="#1E40AF",
    )

    draw_box(
        ax, 0.60, 16.05, 4.70, 2.10,
        "1A. Curriculum & Question Bank",
        [
            "• 5 Engineering Courses, 24 Concepts",
            "• Prerequisite DAG (14 dependency links)",
            "• 288 Questions (12/concept; d ∈ [0.15, 0.88])",
            "• IRT 2PL discrimination a ~ N(2.2, 0.2)",
            "• 25,000 Students (~1.49M interactions)",
        ],
        facecolor="#FFFFFF", edgecolor="#2563EB", header_color="#2563EB",
    )

    draw_box(
        ax, 5.85, 16.05, 4.80, 2.10,
        "1B. 3-Phase Spiral Curriculum",
        [
            "• Student Tiers: 25% Struggling, 50% Avg, 25% Adv",
            "• Phase 1 (Learn): 4–6 Qs per focus concept",
            "• Phase 2 (Spaced Review): 60% prob interleaved",
            "• Phase 3 (Cumulative Quiz): 6–12 mixed Qs",
            "• Between-phase forgetting decay: L ← 0.96 × L",
        ],
        facecolor="#FFFFFF", edgecolor="#2563EB", header_color="#2563EB",
    )

    draw_box(
        ax, 11.20, 16.05, 4.70, 2.10,
        "1C. IRT 2PL + BKT Response Dynamics",
        [
            "• Prereq penalty: ×0.70 if prereq mastery < 0.50",
            "• p_know = σ(a · (θ_eff − diff_logit))",
            "• Guessing (g=0.12) & Slip (s=0.04) noise:",
            "  p_correct = g + (1 − g − s) · p_know",
            "• BKT mastery update after every attempt",
        ],
        facecolor="#FFFFFF", edgecolor="#2563EB", header_color="#2563EB",
    )

    draw_arrow(ax, 5.32, 17.10, 5.83, 17.10, color="#1D4ED8")
    draw_arrow(ax, 10.67, 17.10, 11.18, 17.10, color="#1D4ED8")

    # -------------------------------------------------------------------------
    # STAGE 2: Sequence Preprocessing & Leakage-Free Split (y: 13.55 .. 15.35)
    # -------------------------------------------------------------------------
    draw_group_container(
        ax, 0.35, 13.55, 15.80, 1.80,
        "STAGE 2 — Sequence Encoding, Padding & Student-Level Split",
        facecolor="#F5F3FF", edgecolor="#7C3AED", label_color="#5B21B6",
    )

    draw_box(
        ax, 0.60, 13.75, 7.35, 1.18,
        "2A. Sequence Formulation & Masking",
        [
            "• Map raw IDs → integer indices via keyid2idx.json: tuples (q_t, c_t, r_t)",
            "• Right-truncate to maxlen = 120; batch-pad & build causal target mask (steps 1..L−1)",
        ],
        facecolor="#FFFFFF", edgecolor="#7C3AED", header_color="#7C3AED",
    )

    draw_box(
        ax, 8.55, 13.75, 7.35, 1.18,
        "2B. Strict Student-Level Partition (Zero Student Leakage)",
        [
            "• Train: 17,000 students (85%)  |  Validation: 3,000 students (15%)",
            "• Held-Out Test: 5,000 unseen students (292,939 next-step target predictions)",
        ],
        facecolor="#FFFFFF", edgecolor="#7C3AED", header_color="#7C3AED",
    )

    draw_arrow(ax, 8.25, 15.80, 8.25, 15.37, color="#5B21B6")
    draw_arrow(ax, 7.97, 14.34, 8.53, 14.34, color="#6D28D9")

    # -------------------------------------------------------------------------
    # STAGE 3: Model Architectures — Flagship AKT vs. DKT Baseline (y: 7.75 .. 13.10)
    # -------------------------------------------------------------------------
    draw_group_container(
        ax, 0.35, 7.75, 15.80, 5.35,
        "STAGE 3 — Neural Knowledge Tracing Architectures  (Flagship AKT vs. Baseline DKT)",
        facecolor="#F0FDF4", edgecolor="#059669", label_color="#065F46",
    )

    # Left Sub-container: AKT Flagship (x: 0.60 .. 11.05)
    draw_group_container(
        ax, 0.60, 8.00, 10.45, 4.65,
        "Flagship Model: Optimized Context-Aware AKT  (271,913 params | d_model = 128 | 4 heads)",
        facecolor="#FFFFFF", edgecolor="#0284C7", label_color="#0369A1",
    )

    # AKT Step 1: Rasch Embeddings
    draw_box(
        ax, 0.85, 10.95, 9.95, 1.25,
        "3A. Context-Aware Rasch Embeddings",
        [
            "• Question vector:  q_feat = ConceptEmb(c_t) + scalar_diff(q_t) · QuestionEmb(q_t)   [128-d]",
            "• Split: Target queries q_feat[:, 1:]  |  History keys/values: inter_feat = q_feat[:, :-1] + ResponseEmb(r[:, :-1])",
        ],
        facecolor="#F0F9FF", edgecolor="#0284C7", title_color="#0369A1", body_size=8.4,
    )

    # AKT Step 2 & 3 side-by-side: Question Self-Attention & Knowledge Retriever
    draw_box(
        ax, 0.85, 9.30, 4.75, 1.30,
        "3B. Question Context Self-Attention",
        [
            "• 4-Head Monotonic Attention (Q=target, K/V=hist)",
            "• Log temporal decay: −softplus(θ)·log(1+|i−j|)",
            "• Strict causal upper-triangular mask + Dropout(0.2)",
            "• Gated Residual (GLU) + LayerNorm → q_ctx",
        ],
        facecolor="#F0F9FF", edgecolor="#0284C7", title_color="#0369A1", body_size=8.1,
    )

    draw_box(
        ax, 6.05, 9.30, 4.75, 1.30,
        "3C. Knowledge Retriever Cross-Attention",
        [
            "• 4-Head Monotonic Attention (Q=q_ctx, K/V=inter)",
            "• Retrieves past mastery weighted by recency & skill",
            "• Strict causal mask (no future leakage) + Dropout(0.2)",
            "• Gated Residual (GLU) + LayerNorm → retrieved",
        ],
        facecolor="#F0F9FF", edgecolor="#0284C7", title_color="#0369A1", body_size=8.1,
    )

    # AKT Step 4: Prediction Head (clean 2-line centered layout with wide margins)
    draw_box(
        ax, 0.85, 8.15, 9.95, 0.86,
        "3D. Prediction Head\nConcat[target_q_feat, retrieved] (256-d) → Linear(256→128) → GELU → Dropout(0.2) → Linear(128→1) → Sigmoid → p̂_t",
        facecolor="#E0F2FE", edgecolor="#0284C7", title_color="#0C4A6E", title_size=8.7,
    )

    draw_arrow(ax, 3.22, 10.95, 3.22, 10.63, color="#0284C7")
    draw_arrow(ax, 5.62, 9.95, 6.03, 9.95, color="#0284C7")
    draw_arrow(ax, 8.42, 9.30, 8.42, 9.03, color="#0284C7")

    # Right Sub-container: DKT Baseline (x: 11.35 .. 15.90)
    draw_box(
        ax, 11.35, 8.00, 4.55, 4.65,
        "Baseline: DKT (LSTM)\n(140,064 params)",
        [
            "• Input Interaction Index:",
            "  idx = q_{t−1} + r_{t−1} × 288",
            "",
            "• Dual Embeddings (64-d each):",
            "  Concat[InterEmb, ConceptEmb]",
            "  → 128-d input vector",
            "",
            "• 2-Layer LSTM (hidden=64,",
            "  inter-layer dropout=0.2)",
            "",
            "• Output Layer: Dropout(0.2)",
            "  → Linear(64 → 288) → Sigmoid",
            "",
            "• Gather next-question prob:",
            "  p̂_t = preds.gather(q_t)",
        ],
        facecolor="#FFFFFF", edgecolor="#16A34A", header_color="#16A34A", body_size=8.3,
    )

    draw_arrow(ax, 5.80, 13.55, 5.80, 13.12, color="#059669")
    draw_arrow(ax, 13.60, 13.55, 13.60, 13.12, color="#16A34A")

    # -------------------------------------------------------------------------
    # STAGE 4: Training, Optimization & Calibration (y: 5.15 .. 7.30)
    # -------------------------------------------------------------------------
    draw_group_container(
        ax, 0.35, 5.15, 15.80, 2.15,
        "STAGE 4 — Training, Regularization & Calibration Audit",
        facecolor="#FFFBEB", edgecolor="#D97706", label_color="#92400E",
    )

    draw_box(
        ax, 0.60, 5.38, 7.35, 1.48,
        "4A. Optimization & Regularization",
        [
            "• Loss: Masked Binary Cross-Entropy  BCE(p̂[mask], r[:, 1:][mask])",
            "• AKT: AdamW (lr=1e−3, wd=1e−4) + CosineAnnealingLR (15 ep, η_min=1e−5)",
            "• DKT: Adam (lr=1e−3, wd=1e−5, 12 ep)  |  Both: Grad Clip (norm≤1.0), Batch=128",
            "• Best-Val-AUC Checkpointing + Early Stopping (patience: AKT=5, DKT=4)",
        ],
        facecolor="#FFFFFF", edgecolor="#D97706", header_color="#D97706", body_size=8.3,
    )

    draw_box(
        ax, 8.55, 5.38, 7.35, 1.48,
        "4B. Calibration & Held-Out Test Benchmarks (100% Coverage)",
        [
            "• Validation threshold sweep (0.35–0.65) → optimal cutoff = 0.500",
            "• AKT Flagship: AUC = 0.8449 | Acc = 79.41% | ECE = 0.0134 | Brier = 0.1432",
            "• DKT Baseline: AUC = 0.8360 | Acc = 78.54% | ECE = 0.0158 | Brier = 0.1479",
            "• Saved Best Checkpoints: akt_flagship_best.pt & dkt_baseline_best.pt",
        ],
        facecolor="#FFFFFF", edgecolor="#D97706", header_color="#D97706", body_size=8.3,
    )

    draw_arrow(ax, 5.80, 7.75, 5.80, 7.32, color="#B45309")
    draw_arrow(ax, 13.60, 7.75, 13.60, 7.32, color="#B45309")
    draw_arrow(ax, 7.97, 6.12, 8.53, 6.12, color="#B45309")

    # -------------------------------------------------------------------------
    # STAGE 5: MC-Dropout Uncertainty & Selective Prediction (y: 0.35 .. 4.70)
    # -------------------------------------------------------------------------
    draw_group_container(
        ax, 0.35, 0.35, 15.80, 4.35,
        "STAGE 5 — MC-Dropout Epistemic Uncertainty & Selective Prediction  (paper_comparison_plots.py)",
        facecolor="#FEF2F2", edgecolor="#DC2626", label_color="#991B1B",
    )

    draw_box(
        ax, 0.60, 2.72, 7.35, 1.52,
        "5A. Stochastic Inference (M = 30 MC-Dropout Passes)",
        [
            "• Keep Dropout(p=0.2) active during inference (model.train() + torch.no_grad())",
            "• Run M = 30 stochastic forward passes → {p^(1), …, p^(30)} per target item",
            "• Compute Predictive Mean p̄ = mean(p^(m))  (ECE improves to 0.0046)",
            "• Quantify 4 uncertainty signals: MC Variance (primary), BALD, Entropy, Margin",
        ],
        facecolor="#FFFFFF", edgecolor="#DC2626", header_color="#DC2626", body_size=8.3,
    )

    draw_box(
        ax, 8.55, 2.72, 7.35, 1.52,
        "5B. Selective Prediction Decision Gate (Coverage c = 80%)",
        [
            "• Rank predictions by epistemic uncertainty σ² = Var(p^(m))",
            "• Compute 80th-percentile threshold τ_80 (defer top 20% most uncertain)",
            "• Evaluate risk-coverage curves across c ∈ [50%, 100%] + Fairness (ability",
            "  quartiles) & Targeting (difficulty quartiles) vs. Mitton et al. (2026)",
        ],
        facecolor="#FFFFFF", edgecolor="#DC2626", header_color="#DC2626", body_size=8.3,
    )

    draw_arrow(ax, 8.25, 5.15, 8.25, 4.72, color="#991B1B")
    draw_arrow(ax, 7.97, 3.48, 8.53, 3.48, color="#B91C1C")

    # Decision Outcomes (Bottom Row y: 0.60 .. 2.10)
    draw_box(
        ax, 0.60, 0.60, 7.35, 1.50,
        "LOW UNCERTAINTY (σ² ≤ τ_80) → AUTONOMOUS ACTION (80% Kept)",
        [
            "• High-reliability mastery update & Zone of Proximal Development (ZPD) routing",
            "• AKT @80% Coverage: Acc = 83.49% (+4.01 pp) | AUC = 0.8687 (+2.31 pp) | F1 = 88.45%",
            "• Kept error rate drops to 16.5% → safe for automated adaptive question selection",
        ],
        facecolor="#ECFDF5", edgecolor="#059669", header_color="#059669", body_size=8.3,
    )

    draw_box(
        ax, 8.55, 0.60, 7.35, 1.50,
        "HIGH UNCERTAINTY (σ² > τ_80) → SAFE DEFERRAL (20% Abstained)",
        [
            "• Abstain from updating student mastery score on ambiguous/out-of-distribution cases",
            "• Deferred error rate is 36.6% → 2.22× higher error concentration than kept items",
            "• Trigger safe fallback: diagnostic probe question, AI Tutor hint, or teacher alert",
        ],
        facecolor="#FFF7ED", edgecolor="#EA580C", header_color="#EA580C", body_size=8.3,
    )

    draw_arrow(ax, 10.60, 2.72, 4.28, 2.12, color="#059669", label="Confident (80%)", label_pos=(0.52, 0.04))
    draw_arrow(ax, 12.22, 2.72, 12.22, 2.12, color="#EA580C", label="Uncertain (20%)", label_pos=(0.50, 0.0))

    plt.tight_layout(pad=0.3)
    plt.savefig(out_path, dpi=300, bbox_inches="tight")
    plt.close()
    print(f"Saved Flowchart 1 -> {out_path}")


# =============================================================================
# FLOWCHART 2: Entire Cognify System Architecture (KT Model Unexpanded)
# =============================================================================
def generate_flowchart2_system_architecture(out_path):
    fig, ax = plt.subplots(figsize=(16.5, 14.5))
    ax.set_xlim(0, 16.5)
    ax.set_ylim(0, 14.8)
    ax.axis("off")
    fig.patch.set_facecolor("white")

    # Title Banner
    ax.text(
        8.25, 14.42,
        "Cognify — Complete AI-Powered GATE Learning Platform Architecture",
        ha="center", va="center", fontsize=17.5, fontweight="bold", color="#102A43",
    )
    ax.text(
        8.25, 13.98,
        "End-to-End System Flow: Multi-Role SPA → FastAPI Gateway → RAG, AI Tutor, Learn, Adaptive Quiz & KT Engine → Storage & External AI",
        ha="center", va="center", fontsize=10.3, color="#486581",
    )

    # -------------------------------------------------------------------------
    # LAYER 1: Users & Client Application (y: 11.05 .. 13.55)
    # -------------------------------------------------------------------------
    draw_group_container(
        ax, 0.35, 11.05, 15.80, 2.50,
        "LAYER 1 — Users & React 19 Progressive Web App  (Vite + TypeScript + Tailwind + Zustand)",
        facecolor="#F0F7FF", edgecolor="#2563EB", label_color="#1E40AF",
    )

    # Role Badges across top of Layer 1
    draw_box(ax, 0.65, 12.60, 4.75, 0.55, "Student Role  (Learn, Practice, Quizzes, AI Tutor, Private Docs)",
             facecolor="#DBEAFE", edgecolor="#2563EB", title_color="#1E3A8A", title_size=8.8)
    draw_box(ax, 5.88, 12.60, 4.75, 0.55, "Teacher Role  (Shared Study Material, Course Analytics)",
             facecolor="#DBEAFE", edgecolor="#2563EB", title_color="#1E3A8A", title_size=8.8)
    draw_box(ax, 11.10, 12.60, 4.75, 0.55, "Admin Role  (User Mgmt, Platform Stats, Notification Health)",
             facecolor="#DBEAFE", edgecolor="#2563EB", title_color="#1E3A8A", title_size=8.8)

    # 4 UI Feature Surfaces
    draw_box(
        ax, 0.65, 11.25, 3.60, 1.12,
        "Learn Courses UI",
        ["• NPTEL-style Video Lectures", "• Notes Decks & Key Frames", "• Streaming Lecture Tutor"],
        facecolor="#FFFFFF", edgecolor="#1D4ED8", title_color="#1E40AF", title_size=9.5, body_size=8.2,
    )
    draw_box(
        ax, 4.55, 11.25, 3.60, 1.12,
        "Adaptive Quizzes UI",
        ["• Adaptive & Custom Practice", "• GATE Timed Mock Tests", "• Mastery Dashboard & Hints"],
        facecolor="#FFFFFF", edgecolor="#1D4ED8", title_color="#1E40AF", title_size=9.5, body_size=8.2,
    )
    draw_box(
        ax, 8.45, 11.25, 3.60, 1.12,
        "AI Assistant & Docs UI",
        ["• Streaming RAG Chat + Citations", "• Explain / Diagram / Practice", "• Voice Input (ASR) & TTS"],
        facecolor="#FFFFFF", edgecolor="#1D4ED8", title_color="#1E40AF", title_size=9.5, body_size=8.2,
    )
    draw_box(
        ax, 12.35, 11.25, 3.50, 1.12,
        "Admin & Live Alerts UI",
        ["• Role / Account Controls", "• Real-Time Notification Bell", "• Outbox Delivery Metrics"],
        facecolor="#FFFFFF", edgecolor="#1D4ED8", title_color="#1E40AF", title_size=9.5, body_size=8.2,
    )

    # -------------------------------------------------------------------------
    # LAYER 2: FastAPI API & Realtime Gateway (y: 8.85 .. 10.45)
    # -------------------------------------------------------------------------
    draw_group_container(
        ax, 0.35, 8.85, 15.80, 1.60,
        "LAYER 2 — FastAPI API & Real-Time Gateway  (/api/v1/*  +  WebSocket)",
        facecolor="#F5F3FF", edgecolor="#7C3AED", label_color="#5B21B6",
    )

    draw_box(
        ax, 0.65, 9.05, 4.75, 0.98,
        "Auth, RBAC & Rate Limiting",
        ["• JWT + bcrypt Auth (/auth/signup, login, me)", "• Role Guards + Claude Token Bucket (20 req/min)"],
        facecolor="#FFFFFF", edgecolor="#7C3AED", title_color="#5B21B6", title_size=9.4, body_size=8.2,
    )
    draw_box(
        ax, 5.88, 9.05, 4.75, 0.98,
        "REST API Routers (/api/v1)",
        ["• /learn, /quiz, /documents, /chat, /speech, /admin", "• Pydantic v2 Validation & SSE Streaming Responses"],
        facecolor="#FFFFFF", edgecolor="#7C3AED", title_color="#5B21B6", title_size=9.4, body_size=8.2,
    )
    draw_box(
        ax, 11.10, 9.05, 4.75, 0.98,
        "WebSocket Notification Engine",
        ["• /ws/notifications?token=... with TCP-style Outbox", "• Sequence Numbers, ACKs & Retry/Backoff"],
        facecolor="#FFFFFF", edgecolor="#7C3AED", title_color="#5B21B6", title_size=9.4, body_size=8.2,
    )

    # Arrows Layer 1 <-> Layer 2
    for cx in [2.45, 6.35, 10.25, 14.10]:
        draw_arrow(ax, cx, 11.05, cx, 10.47, color="#4C1D95", lw=1.6)

    # -------------------------------------------------------------------------
    # LAYER 3: Core Application & Intelligence Services (y: 3.90 .. 8.35)
    # -------------------------------------------------------------------------
    draw_group_container(
        ax, 0.35, 3.90, 15.80, 4.45,
        "LAYER 3 — Core Application & AI Intelligence Services  (FastAPI Services + BackgroundTasks)",
        facecolor="#F0FDF4", edgecolor="#059669", label_color="#065F46",
    )

    # Service 1: Learn & Quiz Service
    draw_box(
        ax, 0.65, 5.88, 4.75, 1.65,
        "Learn & Adaptive Quiz Engine",
        [
            "• Serves GATE subjects, units & lectures",
            "• Manages Adaptive, Custom & Mock Test flows",
            "• Tracks per-subtopic readiness & attempts",
            "• Selects next ZPD item or triggers fallback",
        ],
        facecolor="#FFFFFF", edgecolor="#059669", header_color="#059669", body_size=8.2,
    )

    # Black-Box KT Model Module (Prominent, Unexpanded!)
    draw_box(
        ax, 0.65, 4.10, 4.75, 1.38,
        "KT Model & Selective Prediction Module",
        [
            "• Inputs: Student interaction history (q, c, r)",
            "• Outputs: Mastery probability + uncertainty score",
            "• Decision: Confident → adapt | Uncertain → defer",
            "  (Internal architecture detailed in Flowchart 1)",
        ],
        facecolor="#FEF2F2", edgecolor="#DC2626", header_color="#DC2626", body_size=8.2, lw=2.1,
    )

    # Bidirectional link between Quiz Engine and KT Module
    draw_arrow(ax, 2.35, 5.88, 2.35, 5.50, color="#B91C1C", lw=1.7, label="History", label_pos=(0.50, 0.0))
    draw_arrow(ax, 3.70, 5.50, 3.70, 5.88, color="#047857", lw=1.7, label="p̂ + Gate", label_pos=(0.50, 0.0))

    # Service 2: RAG Knowledge Base Pipeline
    draw_box(
        ax, 5.88, 4.10, 4.75, 3.43,
        "RAG Knowledge Base Pipeline",
        [
            "• Document Upload (PDF / DOCX / PPTX / TXT / MD)",
            "  - Shared (Teacher/Admin) vs. Private (Student)",
            "",
            "• Async Background Ingestion (FastAPI Tasks):",
            "  1. Text Extraction (PyMuPDF / python-docx)",
            "  2. Semantic Chunking",
            "  3. Dense Embedding (all-MiniLM-L6-v2, 384-d)",
            "  4. Auto-Summary Generation via Claude",
            "",
            "• Retrieval: Top-K Cosine / pgvector HNSW",
            "  semantic search with source citations",
        ],
        facecolor="#FFFFFF", edgecolor="#0284C7", header_color="#0284C7", body_size=8.2,
    )

    # Service 3: Centralized AI & Speech Services
    draw_box(
        ax, 11.10, 5.82, 4.75, 1.71,
        "AI Orchestration (claude_client.py)",
        [
            "• Single guarded Anthropic Claude wrapper",
            "• Dev/Prod model switch (Haiku 4.5 default)",
            "• Powers: RAG Chat, Lecture Tutor, Quiz",
            "  Explanations & Deferred KT Fallback Hints",
        ],
        facecolor="#FFFFFF", edgecolor="#D97706", header_color="#D97706", body_size=8.2,
    )

    draw_box(
        ax, 11.10, 4.10, 4.75, 1.42,
        "Speech & Voice Service (/speech/*)",
        [
            "• ElevenLabs Scribe ASR & Neural TTS",
            "• OpenAI Whisper transcription fallback",
            "• Conversational-Agent signed URLs + browser",
            "  Web Speech API graceful fallback",
        ],
        facecolor="#FFFFFF", edgecolor="#D97706", header_color="#B45309", body_size=8.2,
    )

    # Cross-service arrows inside Layer 3
    draw_arrow(ax, 10.65, 6.68, 11.08, 6.68, color="#0284C7", lw=1.6)
    # Clean orthogonal bus in dedicated corridor (y=7.78) between Layer 3 header (y=8.21) and boxes (y=7.53)
    ax.plot([4.60, 4.60, 12.10], [7.54, 7.78, 7.78],
            color="#D97706", linewidth=1.5, linestyle="--", zorder=4)
    draw_arrow(ax, 12.10, 7.78, 12.10, 7.55, color="#D97706", lw=1.5, ls="--")
    ax.text(
        8.25, 7.78,
        "Tutor Hints & Quiz Explanations (Claude)",
        ha="center", va="center", fontsize=8.0, fontweight="bold", color="#B45309",
        bbox=dict(boxstyle="round,pad=0.18", fc="#FFFBEB", ec="#D97706", lw=0.8),
        zorder=5,
    )

    # Arrows Layer 2 -> Layer 3
    draw_arrow(ax, 3.00, 8.85, 3.00, 8.37, color="#059669", lw=1.7)
    draw_arrow(ax, 8.25, 8.85, 8.25, 8.37, color="#0284C7", lw=1.7)
    draw_arrow(ax, 13.45, 8.85, 13.45, 8.37, color="#D97706", lw=1.7)

    # -------------------------------------------------------------------------
    # LAYER 4: Persistence, Content & External Providers (y: 0.45 .. 3.25)
    # -------------------------------------------------------------------------
    draw_group_container(
        ax, 0.35, 0.45, 15.80, 2.80,
        "LAYER 4 — Data Persistence, Curated Content Store & External Cloud Services",
        facecolor="#FFFBEB", edgecolor="#B45309", label_color="#78350F",
    )

    draw_box(
        ax, 0.65, 0.72, 4.75, 2.02,
        "Curated Content Store (Disk JSON)",
        [
            "• backend/content/learn/<subject>/<unit>/",
            "• GATE 2027 Syllabus & Unit Catalog",
            "• Lecture Transcripts, Notes Decks & Frames",
            "• Calibrated Question Banks (697 CS-OS Qs)",
            "• Built offline via Learn & Quiz pipelines",
        ],
        facecolor="#FFFFFF", edgecolor="#475569", header_color="#475569", body_size=8.2,
    )

    draw_box(
        ax, 5.88, 0.72, 4.75, 2.02,
        "Relational + Vector Database",
        [
            "• Local: SQLite  |  Prod: Supabase Postgres",
            "• pgvector + HNSW index (384-d embeddings)",
            "• Row-Level Security (RLS) on all tables",
            "• Stores: Users, Profiles, Docs, Chunks,",
            "  Chat History, Quiz Attempts & Mastery",
        ],
        facecolor="#FFFFFF", edgecolor="#0F766E", header_color="#0F766E", body_size=8.2,
    )

    draw_box(
        ax, 11.10, 0.72, 4.75, 2.02,
        "External AI & Model Artifacts",
        [
            "• Anthropic Claude API (LLM reasoning/SSE)",
            "• ElevenLabs / Whisper APIs (ASR & TTS)",
            "• Local Sentence-Transformers Model Weights",
            "• Trained KT Checkpoints (akt_flagship_best.pt)",
            "• Deployed via Vercel (FE) & Render (BE)",
        ],
        facecolor="#FFFFFF", edgecolor="#9333EA", header_color="#9333EA", body_size=8.2,
    )

    # Arrows Layer 3 -> Layer 4
    draw_arrow(ax, 3.00, 3.95, 3.00, 3.27, color="#475569", lw=1.7)
    draw_arrow(ax, 8.25, 3.95, 8.25, 3.27, color="#0F766E", lw=1.7)
    draw_arrow(ax, 13.45, 3.95, 13.45, 3.27, color="#9333EA", lw=1.7)

    plt.tight_layout(pad=0.3)
    plt.savefig(out_path, dpi=300, bbox_inches="tight")
    plt.close()
    print(f"Saved Flowchart 2 -> {out_path}")


if __name__ == "__main__":
    generate_flowchart1_kt_model(os.path.join(PLOTS_DIR, "flowchart1_kt_model_methodology.png"))
    generate_flowchart2_system_architecture(os.path.join(PLOTS_DIR, "flowchart2_cognify_system_architecture.png"))
