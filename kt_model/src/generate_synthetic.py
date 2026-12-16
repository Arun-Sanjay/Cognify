"""
Production Synthetic Knowledge Tracing Generator
Simulates realistic learning trajectories across 5 engineering courses (24 concepts, 288 questions).
Uses Spiral Curriculum (spaced practice, review checks, and cumulative quizzes) with BKT + IRT 2PL dynamics.
"""
import os
import json
import csv
import time
import random
import argparse
import numpy as np

parser = argparse.ArgumentParser(description="Generate Synthetic Spiral Curriculum KT Dataset")
parser.add_argument("--train-students", type=int, default=20000, help="Number of training/validation students (default: 20000)")
parser.add_argument("--test-students", type=int, default=5000, help="Number of test students (default: 5000)")
parser.add_argument("--seed", type=int, default=42, help="Random seed (default: 42)")
parser.add_argument("--output-dir", help="Write a new simulation to this directory")
parser.add_argument("--oracle", action="store_true", help="Save the expected accuracy of the simulator-state oracle")
parser.add_argument("--disable-prerequisites", action="store_true")
args = parser.parse_args()
if (args.oracle or args.disable_prerequisites) and not args.output_dir:
    parser.error("Research simulations require --output-dir")

random.seed(args.seed)
np.random.seed(args.seed)

HERE = os.path.dirname(os.path.abspath(__file__))
KT_MODEL_DIR = os.path.dirname(HERE)
DATA_DIR = os.path.join(KT_MODEL_DIR, "data", "synthetic")
MODELS_DIR = os.path.join(KT_MODEL_DIR, "models")
RESULTS_DIR = os.path.join(KT_MODEL_DIR, "results")

if args.output_dir:
    requested = os.path.abspath(args.output_dir)
    if os.path.realpath(requested) == os.path.realpath(DATA_DIR):
        parser.error("--output-dir must differ from the tracked benchmark dataset")
    DATA_DIR = requested
    os.makedirs(DATA_DIR, exist_ok=False)
else:
    os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(RESULTS_DIR, exist_ok=True)

# -----------------------------------------------------------------------------
# 1. Course & Concept Definitions (5 Courses, 24 Concepts)
# -----------------------------------------------------------------------------
CONCEPTS = [
    # 1. Engineering Mathematics
    ("math_limits",         "Calculus: Limits & Continuity",           "Engineering Mathematics", 0.50),
    ("math_derivatives",    "Calculus: Derivatives & Differentiation", "Engineering Mathematics", 0.55),
    ("math_integration",    "Calculus: Integration & Applications",    "Engineering Mathematics", 0.62),
    ("math_linear_algebra", "Linear Algebra: Matrices & Systems",      "Engineering Mathematics", 0.58),
    ("math_diff_eq",        "Differential Equations",                  "Engineering Mathematics", 0.70),
    ("math_prob_stats",     "Probability & Statistics",                "Engineering Mathematics", 0.54),

    # 2. Applied Physics
    ("phys_mechanics",      "Mechanics & Dynamics",                    "Applied Physics",         0.55),
    ("phys_thermo",         "Engineering Thermodynamics",              "Applied Physics",         0.62),
    ("phys_electromagnet",  "Electromagnetism & AC Circuits",          "Applied Physics",         0.65),
    ("phys_modern",         "Modern Physics & Semiconductor Basics",   "Applied Physics",         0.68),

    # 3. Programming & Computer Science
    ("prog_c_syntax",       "C Syntax & Control Structures",           "Programming & CS",        0.42),
    ("prog_pointers",       "Pointers & Dynamic Memory",               "Programming & CS",        0.70),
    ("prog_data_structs",   "Data Structures: Stacks, Queues, Trees",   "Programming & CS",        0.62),
    ("prog_algorithms",     "Algorithms: Sorting & Searching",         "Programming & CS",        0.64),
    ("prog_oop",            "Object-Oriented Programming (OOP)",       "Programming & CS",        0.55),
    ("prog_sql",            "Relational Databases & SQL Queries",      "Programming & CS",        0.48),

    # 4. Basic Engineering Sciences
    ("eng_electrical",      "Basic Electrical (Ohm's, KCL, KVL)",      "Basic Engineering",       0.52),
    ("eng_electronics",     "Analog Electronics: Diodes & Transistors", "Basic Engineering",      0.65),
    ("eng_strength_mat",    "Strength of Materials & Stresses",        "Basic Engineering",       0.68),
    ("eng_fluid_mech",      "Fluid Mechanics & Hydraulics",            "Basic Engineering",       0.66),
    ("eng_drawing",         "Engineering Graphics & Projections",      "Basic Engineering",       0.48),

    # 5. Technical Communication & Academic Skills
    ("eng_tech_writing",    "Technical Report Writing",                "Academic Skills",         0.40),
    ("eng_reading_comp",    "Scientific Reading Comprehension",        "Academic Skills",         0.38),
    ("eng_time_mgmt",       "Study Strategy & Problem-Solving Speed",  "Academic Skills",         0.36),
]

PREREQUISITES = {
    "math_derivatives":   ["math_limits"],
    "math_integration":   ["math_derivatives"],
    "math_diff_eq":        ["math_derivatives", "math_linear_algebra"],
    "phys_mechanics":     ["math_derivatives"],
    "phys_thermo":        ["phys_mechanics"],
    "phys_electromagnet": ["math_integration", "phys_mechanics"],
    "prog_pointers":      ["prog_c_syntax"],
    "prog_data_structs":  ["prog_c_syntax", "prog_pointers"],
    "prog_algorithms":    ["prog_data_structs"],
    "prog_oop":           ["prog_c_syntax"],
    "eng_electrical":     ["phys_electromagnet"],
    "eng_electronics":    ["eng_electrical", "phys_modern"],
    "eng_strength_mat":   ["phys_mechanics"],
    "eng_fluid_mech":     ["phys_mechanics"],
}

CONCEPT_IDS = [c[0] for c in CONCEPTS]
CONCEPT_META = {c[0]: {"name": c[1], "subject": c[2], "difficulty": c[3]} for c in CONCEPTS}
NUM_CONCEPTS = len(CONCEPT_IDS)
CID_TO_IDX = {c: i for i, c in enumerate(CONCEPT_IDS)}

# -----------------------------------------------------------------------------
# 2. Question Generation (12 Questions per Concept = 288 Total)
# -----------------------------------------------------------------------------
QUESTIONS = []
qid_counter = 1
for cid in CONCEPT_IDS:
    meta = CONCEPT_META[cid]
    base_diff = meta["difficulty"]
    diff_offsets = [-0.18, -0.12, -0.08, -0.04, 0.0, 0.04, 0.08, 0.12, 0.16, 0.20, 0.24, 0.28]
    for j, offset in enumerate(diff_offsets):
        q_diff = float(np.clip(base_diff + offset, 0.15, 0.88))
        discrimination = float(np.clip(np.random.normal(2.2, 0.2), 1.8, 2.8))
        QUESTIONS.append({
            "question_id": qid_counter,
            "concept_id": cid,
            "difficulty": round(q_diff, 3),
            "discrimination": round(discrimination, 2),
            "name": f"{meta['name']} Q{j+1}",
        })
        qid_counter += 1

NUM_QUESTIONS = len(QUESTIONS)
QID_TO_IDX = {str(q["question_id"]): i for i, q in enumerate(QUESTIONS)}
QUESTIONS_BY_CONCEPT = {}
for q in QUESTIONS:
    QUESTIONS_BY_CONCEPT.setdefault(q["concept_id"], []).append(q)

print(f"Generated {NUM_QUESTIONS} questions across {NUM_CONCEPTS} concepts.")

# -----------------------------------------------------------------------------
# 3. Student Population & Spiral Curriculum Simulation
# -----------------------------------------------------------------------------
STUDENT_PROFILES = [
    # (tier, weight, initial_mastery_range, learning_rate_range)
    ("struggling", 0.25, (0.08, 0.25), (0.12, 0.22)),
    ("average",    0.50, (0.30, 0.60), (0.22, 0.35)),
    ("advanced",   0.25, (0.65, 0.90), (0.32, 0.48)),
]

def sample_student_profile():
    r = random.random()
    cumulative = 0.0
    for tier, weight, init_range, lr_range in STUDENT_PROFILES:
        cumulative += weight
        if r <= cumulative:
            return tier, init_range, lr_range
    return "average", (0.30, 0.60), (0.22, 0.35)

def sigmoid(x):
    return 1.0 / (1.0 + np.exp(-x))

def logit(p):
    p = np.clip(p, 1e-4, 1.0 - 1e-4)
    return np.log(p / (1.0 - p))

def simulate_student(student_id):
    tier, init_range, lr_range = sample_student_profile()

    # Latent knowledge state L in [0, 1] for each concept
    mastery = {}
    for cid in CONCEPT_IDS:
        meta = CONCEPT_META[cid]
        base_init = random.uniform(init_range[0], init_range[1])
        base_init = np.clip(base_init - (meta["difficulty"] - 0.5) * 0.3, 0.05, 0.95)
        mastery[cid] = float(base_init)

    base_lr = random.uniform(lr_range[0], lr_range[1])

    seq_questions = []
    seq_concepts = []
    seq_responses = []

    # Choose a coherent curriculum of 4 to 6 focus concepts for this student
    # ensuring prerequisite chains are preserved
    n_curriculum = random.randint(4, 6)
    curriculum = random.sample(CONCEPT_IDS, k=n_curriculum)
    # Add prerequisites of selected concepts if missing
    for c in list(curriculum):
        for p in PREREQUISITES.get(c, []):
            if p not in curriculum:
                curriculum.append(p)

    # Spiral phases:
    # Phase 1: Module Learning for each concept (4-6 questions per concept)
    # Phase 2: Spaced Review (2-3 questions per concept interleaved)
    # Phase 3: Comprehensive Assessment / Quiz (interleaved questions from all learned concepts)
    
    phases = []
    # Phase 1: Initial practice blocks
    for c in curriculum:
        phases.append(("learn", c, random.randint(4, 6)))
        # Interleaved mini-review of previously touched concepts
        seen_so_far = [p[1] for p in phases if p[0] == "learn"]
        if len(seen_so_far) >= 2 and random.random() < 0.60:
            review_c = random.choice(seen_so_far[:-1])
            phases.append(("review", review_c, random.randint(2, 4)))

    # Phase 2: Final Comprehensive Cumulative Quiz (6 to 12 questions sampled from curriculum)
    for _ in range(random.randint(6, 12)):
        c = random.choice(curriculum)
        phases.append(("quiz", c, 1))

    oracle_sum, oracle_count = 0., 0
    for phase_type, cid, n_items in phases:
        cand_qs = QUESTIONS_BY_CONCEPT.get(cid)
        if not cand_qs:
            continue

        # Forgetting / time decay between phases
        if phase_type in ("review", "quiz"):
            mastery[cid] = float(np.clip(mastery[cid] * 0.96, 0.05, 0.99))

        for _ in range(n_items):
            q = random.choice(cand_qs)
            current_L = mastery[cid]

            # Prerequisite effect
            prereq_factor = 1.0
            for p in (() if args.disable_prerequisites else PREREQUISITES.get(cid, [])):
                if mastery.get(p, 0.5) < 0.50:
                    prereq_factor *= 0.70

            # True knowledge probability
            effective_theta = logit(current_L) * prereq_factor
            diff_logit = (q["difficulty"] - 0.5) * 3.0
            p_know = sigmoid(q["discrimination"] * (effective_theta - diff_logit))

            slip = 0.04
            guess = 0.12
            p_correct = guess + (1.0 - guess - slip) * p_know
            p_correct = float(np.clip(p_correct, 0.05, 0.96))

            if seq_responses and args.oracle:
                oracle_sum += max(p_correct, 1 - p_correct)
                oracle_count += 1
            correct = 1 if random.random() < p_correct else 0

            seq_questions.append(str(q["question_id"]))
            seq_concepts.append(cid)
            seq_responses.append(str(correct))

            # BKT Knowledge Update: learning transition on attempt
            learn_gain = base_lr * (0.8 + 0.5 * correct) * prereq_factor
            mastery[cid] = float(np.clip(current_L + (1.0 - current_L) * learn_gain, 0.05, 0.99))

    return {
        "uid": student_id,
        "questions": ",".join(seq_questions),
        "concepts": ",".join(seq_concepts),
        "responses": ",".join(seq_responses),
        "oracle_sum": oracle_sum,
        "oracle_count": oracle_count,
        "tier": tier,
        "length": len(seq_questions),
    }

# -----------------------------------------------------------------------------
# 4. Stream-Generate Population & Write PyKT-Compatible CSVs
# -----------------------------------------------------------------------------
def generate_and_write_csv(filepath, prefix, n_students):
    total_interactions = 0
    oracle_sum, oracle_count = 0., 0
    min_len = float("inf")
    max_len = 0
    t0 = time.time()
    with open(filepath, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["uid", "questions", "concepts", "responses"])
        for i in range(n_students):
            s = simulate_student(f"{prefix}_{i}")
            writer.writerow([s["uid"], s["questions"], s["concepts"], s["responses"]])
            oracle_sum += s["oracle_sum"]
            oracle_count += s["oracle_count"]
            l = s["length"]
            total_interactions += l
            if l < min_len:
                min_len = l
            if l > max_len:
                max_len = l
            if (i + 1) % 5000 == 0 or (i + 1) == n_students:
                print(f"  [{prefix}] {i + 1:,}/{n_students:,} students ({total_interactions:,} interactions) in {time.time() - t0:.1f}s")
    if args.oracle:
        with open(filepath + ".oracle.json", "w", encoding="utf-8") as output:
            json.dump({
                "targets": oracle_count,
                "expected_accuracy": oracle_sum / oracle_count if oracle_count else None,
            }, output)
    return total_interactions, int(min_len), int(max_len)

train_csv_path = os.path.join(DATA_DIR, "train_valid.csv")
test_csv_path  = os.path.join(DATA_DIR, "test.csv")

print(f"Simulating {args.train_students:,} training students (Spiral Curriculum)...")
train_interactions, train_min, train_max = generate_and_write_csv(train_csv_path, "train", args.train_students)

print(f"Simulating {args.test_students:,} unseen test students (Spiral Curriculum)...")
test_interactions, test_min, test_max = generate_and_write_csv(test_csv_path, "test", args.test_students)

total_interactions = train_interactions + test_interactions
print(f"\nTotal simulated interactions: {total_interactions:,} across {args.train_students + args.test_students:,} students")
print(f"  * Train: {train_interactions:,} interactions (avg {train_interactions/args.train_students:.1f}, min {train_min}, max {train_max})")
print(f"  * Test : {test_interactions:,} interactions (avg {test_interactions/args.test_students:.1f}, min {test_min}, max {test_max})")

keyid2idx = {
    "questions": QID_TO_IDX,
    "concepts":  CID_TO_IDX,
}
with open(os.path.join(DATA_DIR, "keyid2idx.json"), "w", encoding="utf-8") as f:
    json.dump(keyid2idx, f, indent=2)

concept_map = {}
for cid in CONCEPT_IDS:
    meta = CONCEPT_META[cid]
    concept_map[str(CID_TO_IDX[cid])] = {
        "id": cid,
        "display_name": meta["name"],
        "subject": meta["subject"],
        "base_difficulty": meta["difficulty"],
        "prerequisites": PREREQUISITES.get(cid, []),
    }
with open(os.path.join(DATA_DIR, "concept_map.json"), "w", encoding="utf-8") as f:
    json.dump(concept_map, f, indent=2)

data_config = {
    "synthetic_diploma": {
        "dpath": os.path.abspath(DATA_DIR),
        "num_q": NUM_QUESTIONS,
        "num_c": NUM_CONCEPTS,
        "input_type": ["questions", "concepts"],
        "max_concepts": 1,
        "min_seq_len": 3,
        "maxlen": 200,
        "emb_path": "",
        "train_valid_original_file": "train_valid.csv",
        "train_valid_file": "train_valid_sequences.csv",
        "folds": [0, 1, 2, 3, 4],
        "test_original_file": "test.csv",
        "test_file": "test_sequences.csv",
    }
}
with open(os.path.join(DATA_DIR, "data_config.json"), "w", encoding="utf-8") as f:
    json.dump(data_config, f, indent=2)

print("\n" + "=" * 65)
print("SUCCESS: Spiral Curriculum Dataset Generated!")
print("=" * 65)
