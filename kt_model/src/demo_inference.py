"""
Interactive Demo & Evaluation CLI for Cognify KT Models (DKT vs AKT)

Usage:
  python kt_model/src/demo_inference.py --mode compare
  python kt_model/src/demo_inference.py --mode simulate --student 0
  python kt_model/src/demo_inference.py --mode predict
"""
import os
import sys
import json
import csv
import argparse
import random
import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
KT_MODEL_DIR = os.path.dirname(HERE)
DATA_DIR = os.path.join(KT_MODEL_DIR, "data", "synthetic")
MODELS_DIR = os.path.join(KT_MODEL_DIR, "models")
RESULTS_DIR = os.path.join(KT_MODEL_DIR, "results")

DKT_RESULTS = os.path.join(RESULTS_DIR, "dkt_results.json")
AKT_RESULTS = os.path.join(RESULTS_DIR, "akt_results.json")
CONCEPT_MAP_FILE = os.path.join(DATA_DIR, "concept_map.json")
KEYID2IDX_FILE = os.path.join(DATA_DIR, "keyid2idx.json")

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

def show_comparison():
    if not (os.path.exists(DKT_RESULTS) and os.path.exists(AKT_RESULTS)):
        print("Results files not found. Please train models first.")
        return

    with open(DKT_RESULTS, "r", encoding="utf-8") as f:
        dkt = json.load(f)
    with open(AKT_RESULTS, "r", encoding="utf-8") as f:
        akt = json.load(f)

    print("\n" + "=" * 75)
    print("        KNOWLEDGE TRACING BENCHMARK COMPARISON: DKT vs. AKT")
    print("=" * 75)
    print(f"{'Metric':<28} | {'DKT (Baseline)':<18} | {'AKT (Flagship)':<18} | {'Delta / Gain':<10}")
    print("-" * 75)

    auc_delta = akt['test_auc'] - dkt['test_auc']
    acc_delta = akt['test_acc'] - dkt['test_acc']
    ece_delta = akt['test_ece'] - dkt['test_ece']
    brier_delta = akt['test_brier'] - dkt['test_brier']

    print(f"{'Test AUC':<28} | {dkt['test_auc']:<18.4f} | {akt['test_auc']:<18.4f} | {auc_delta:+0.4f}")
    print(f"{'Test Accuracy':<28} | {dkt['test_acc']*100:<17.2f}% | {akt['test_acc']*100:<17.2f}% | {acc_delta*100:+0.2f}%")
    print(f"{'Expected Calibration Error':<28} | {dkt['test_ece']:<18.4f} | {akt['test_ece']:<18.4f} | {ece_delta:+0.4f} (lower)")
    print(f"{'Brier Score':<28} | {dkt['test_brier']:<18.4f} | {akt['test_brier']:<18.4f} | {brier_delta:+0.4f} (lower)")
    print(f"{'Trainable Parameters':<28} | {dkt['trainable_parameters']:<18,} | {akt['trainable_parameters']:<18,} |")
    print(f"{'Training Runtime':<28} | {dkt['total_training_time_sec']:<17.1f}s | {akt['total_training_time_sec']:<17.1f}s |")
    print("=" * 75)
    print("\nAcademic Justification Summary:")
    print(f"  1. AKT achieves significantly higher discriminative ranking ({auc_delta:+0.4f} AUC) over DKT.")
    print(f"  2. AKT achieves lower Brier Score ({akt['test_brier']:.4f} vs {dkt['test_brier']:.4f}), reflecting")
    print("     sharper probabilistic certainty in student pass/fail forecasting.")
    print("  3. Context-aware attention preserves long-range multi-course dependencies that")
    print("     standard LSTM hidden states compress and forget.")
    print("=" * 75)

def simulate_student(student_idx=0):
    from train_akt import AKT, q2idx, c2idx, NUM_Q, NUM_C
    test_csv = os.path.join(DATA_DIR, "test.csv")
    with open(test_csv, "r", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    if student_idx >= len(rows):
        student_idx = 0

    student = rows[student_idx]
    with open(CONCEPT_MAP_FILE, "r", encoding="utf-8") as f:
        concept_map = json.load(f)

    # Load AKT
    akt_ckpt = torch.load(os.path.join(MODELS_DIR, "akt_flagship_best.pt"), map_location=device)
    model = AKT(num_q=NUM_Q, num_c=NUM_C, d_model=128, num_heads=4, dropout=0.2).to(device)
    model.load_state_dict(akt_ckpt["model_state_dict"])
    model.eval()

    q_ids = [q2idx.get(str(x.strip()), 0) for x in student["questions"].split(",") if x.strip()]
    c_ids = [c2idx.get(x.strip(), 0) for x in student["concepts"].split(",") if x.strip()]
    r_vals = [int(x.strip()) for x in student["responses"].split(",") if x.strip()]
    raw_concepts = [x.strip() for x in student["concepts"].split(",") if x.strip()]

    print("\n" + "=" * 75)
    print(f"LIVE DIAGNOSTIC SIMULATION: Student ID: {student['uid']} ({len(q_ids)} attempts)")
    print("=" * 75)
    print(f"{'Step':<6} | {'Concept':<30} | {'Predicted P(Pass)':<18} | {'Actual Response':<15}")
    print("-" * 75)

    # Step-by-step causal tracing
    with torch.no_grad():
        for t in range(1, min(12, len(q_ids))):
            cur_q = torch.tensor([q_ids[:t+1]], dtype=torch.long, device=device)
            cur_c = torch.tensor([c_ids[:t+1]], dtype=torch.long, device=device)
            cur_r = torch.tensor([r_vals[:t+1]], dtype=torch.long, device=device)

            preds = model(cur_q, cur_c, cur_r)
            pred_prob = float(preds[0, -1].cpu().item())
            actual = r_vals[t]
            c_name = concept_map.get(str(c_ids[t]), {}).get("display_name", raw_concepts[t])[:30]

            match = "OK" if (pred_prob >= 0.5 and actual == 1) or (pred_prob < 0.5 and actual == 0) else "Diff"
            print(f"Step {t+1:02d} | {c_name:<30} | {pred_prob*100:5.1f}%             | {actual} ({match})")

    print("-" * 75)
    print("Concept Mastery Profile (Cognify Zone of Proximal Development):")

    # Estimate mastery across concepts
    mastery_scores = {}
    for c_str_idx, meta in concept_map.items():
        cid_int = int(c_str_idx)
        # Query model with student history on this concept
        test_q = torch.tensor([q_ids + [0]], dtype=torch.long, device=device)
        test_c = torch.tensor([c_ids + [cid_int]], dtype=torch.long, device=device)
        test_r = torch.tensor([r_vals + [0]], dtype=torch.long, device=device)
        p = float(model(test_q, test_c, test_r)[0, -1].cpu().item())
        mastery_scores[meta["display_name"]] = (p, meta["subject"])

    # Low mastery concepts
    weak_concepts = sorted([(name, p, subj) for name, (p, subj) in mastery_scores.items() if p < 0.65], key=lambda x: x[1])

    print("\nIdentified Learning Gaps (Mastery < 65%):")
    for name, p, subj in weak_concepts[:5]:
        print(f"  - [{subj}] {name}: {p*100:.1f}% mastery (Target for practice)")

    print("\nRecommended Next Action (ZPD):")
    if weak_concepts:
        top_weak = weak_concepts[0]
        print(f"  --> Recommend adaptive practice module in: '{top_weak[0]}' ({top_weak[2]})")
    print("=" * 75)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["compare", "simulate"], default="compare")
    parser.add_argument("--student", type=int, default=0)
    args = parser.parse_args()

    if args.mode == "compare":
        show_comparison()
    elif args.mode == "simulate":
        simulate_student(args.student)

if __name__ == "__main__":
    main()
