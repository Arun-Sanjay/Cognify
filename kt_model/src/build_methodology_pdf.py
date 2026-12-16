"""
Build a clean, shareable, multi-page PDF document of the Cognify Methodology,
Flowcharts, Explanations, Mathematical Formulas, and Paper Comparison Justification.

Output:
  kt_model/results/Cognify_Methodology_and_Formulas.pdf
"""
import os
import base64
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
KT_MODEL_DIR = os.path.dirname(HERE)
RESULTS_DIR = os.path.join(KT_MODEL_DIR, "results")
PLOTS_DIR = os.path.join(RESULTS_DIR, "presentation_plots")

FLOWCHART1_PNG = os.path.join(PLOTS_DIR, "flowchart1_kt_model_methodology.png")
FLOWCHART2_PNG = os.path.join(PLOTS_DIR, "flowchart2_cognify_system_architecture.png")
OUT_PDF = os.path.join(RESULTS_DIR, "Cognify_Methodology_and_Formulas.pdf")

EDGE_CANDIDATES = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


def img_to_data_uri(path: str) -> str:
    with open(path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def build_html(fc1_uri: str, fc2_uri: str) -> str:
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Cognify — System &amp; Knowledge Tracing Methodology</title>
<style>
  @page {{
    size: A4 portrait;
    margin: 11mm 13mm 12mm 13mm;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
    color: #1e293b;
    font-size: 9.0pt;
    line-height: 1.40;
    margin: 0;
    padding: 0;
  }}

  /* Cover / Header Banner */
  .hero {{
    background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
    color: #ffffff;
    padding: 13px 18px;
    border-radius: 9px;
    margin-bottom: 10px;
  }}
  .hero h1 {{
    margin: 0 0 3px 0;
    font-size: 16.5pt;
    letter-spacing: -0.2px;
  }}
  .hero .subtitle {{
    font-size: 9.1pt;
    color: #cbd5e1;
    margin: 0 0 8px 0;
  }}
  .meta-pills {{
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }}
  .pill {{
    background: rgba(255, 255, 255, 0.14);
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 999px;
    padding: 2px 9px;
    font-size: 7.8pt;
    color: #f8fafc;
  }}

  h2 {{
    font-size: 12.0pt;
    color: #0f172a;
    border-bottom: 2px solid #2563eb;
    padding-bottom: 3px;
    margin: 10px 0 6px 0;
    page-break-after: avoid;
  }}
  h3 {{
    font-size: 9.6pt;
    color: #1e3a8a;
    margin: 7px 0 3px 0;
    page-break-after: avoid;
  }}
  p {{ margin: 3px 0 5px 0; }}
  ul {{ margin: 3px 0 4px 0; padding-left: 16px; }}
  li {{ margin-bottom: 2px; }}

  .stage-card {{
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-left: 4px solid #2563eb;
    border-radius: 6px;
    padding: 6px 10px;
    margin-bottom: 6px;
    page-break-inside: avoid;
  }}
  .stage-card.purple {{ border-left-color: #7c3aed; }}
  .stage-card.green  {{ border-left-color: #059669; }}
  .stage-card.amber  {{ border-left-color: #d97706; }}
  .stage-card.red    {{ border-left-color: #dc2626; }}
  .stage-card h3 {{ margin-top: 0; margin-bottom: 2px; }}

  /* Clean Math Formula Cards */
  .formula-grid {{
    display: flex;
    flex-direction: column;
    gap: 5px;
  }}
  .formula-card {{
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 5px 10px;
    page-break-inside: avoid;
  }}
  .formula-title {{
    font-size: 8.6pt;
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 2px;
  }}
  .math-eq {{
    font-family: 'Cambria Math', 'Times New Roman', Georgia, serif;
    font-size: 10.2pt;
    color: #0f172a;
    background: #f1f5f9;
    border-radius: 4px;
    padding: 4px 10px;
    margin: 2px 0;
    text-align: center;
    letter-spacing: 0.15px;
  }}
  .frac {{
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    vertical-align: middle;
    margin: 0 3px;
    font-size: 0.90em;
    line-height: 1.12;
  }}
  .frac .num {{
    border-bottom: 1px solid #0f172a;
    padding: 0 3px 1px 3px;
  }}
  .frac .den {{
    padding: 1px 3px 0 3px;
  }}
  .formula-note {{
    font-size: 8.0pt;
    color: #475569;
    margin-top: 2px;
  }}

  /* Tables */
  table {{
    width: 100%;
    border-collapse: collapse;
    margin: 6px 0 10px 0;
    font-size: 8.7pt;
    page-break-inside: avoid;
  }}
  th {{
    background: #1e3a8a;
    color: #ffffff;
    text-align: left;
    padding: 6px 8px;
    font-weight: 600;
  }}
  td {{
    border-bottom: 1px solid #e2e8f0;
    padding: 5px 8px;
  }}
  tr:nth-child(even) td {{ background: #f8fafc; }}
  .num-col {{ text-align: right; font-variant-numeric: tabular-nums; }}

  /* Flowchart Pages */
  .page-break {{ page-break-before: always; }}
  .figure-wrap {{
    text-align: center;
    margin-top: 4px;
  }}
  .figure-wrap img {{
    max-width: 100%;
    max-height: 235mm;
    width: auto;
    height: auto;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    padding: 4px;
    background: #ffffff;
  }}
  .caption {{
    font-size: 8.6pt;
    color: #475569;
    margin-top: 6px;
    font-style: italic;
  }}

  .callout {{
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    border-left: 4px solid #2563eb;
    border-radius: 6px;
    padding: 8px 12px;
    margin: 8px 0;
    font-size: 8.9pt;
    page-break-inside: avoid;
  }}
  .footer-note {{
    margin-top: 10px;
    font-size: 8pt;
    color: #64748b;
    text-align: center;
    border-top: 1px solid #e2e8f0;
    padding-top: 6px;
  }}
</style>
</head>
<body>

<!-- ==================== PAGE 1: OVERVIEW & KT METHODOLOGY ==================== -->
<div class="hero">
  <h1>Cognify — System &amp; Knowledge Tracing Methodology</h1>
  <p class="subtitle">AI-Powered GATE Learning Platform with Context-Aware Attentive Knowledge Tracing &amp; MC-Dropout Selective Prediction</p>
  <div class="meta-pills">
    <span class="pill">Dataset: 1.49M Synthetic Spiral Interactions (25k Students)</span>
    <span class="pill">Flagship AKT: 271,913 Params | 0.8449 Test AUC</span>
    <span class="pill">Selective Prediction @80%: 83.49% Acc (+4.01 pp) | 2.22&times; Error Ratio</span>
    <span class="pill">Benchmark: Mitton et al. (2026)</span>
  </div>
</div>

<h2>1. Knowledge Tracing &amp; Selective Prediction Methodology</h2>
<p>
  The Cognify Knowledge Tracing (KT) pipeline predicts a student's probability of answering the next question correctly
  from their past interaction sequence and quantifies <strong>epistemic uncertainty</strong> via Monte Carlo Dropout
  so the adaptive engine only takes autonomous actions when confident and safely defers ambiguous cases.
</p>

<div class="stage-card">
  <h3>Stage 1 — Synthetic Spiral Curriculum Data Generation (<code>generate_synthetic.py</code>)</h3>
  <ul>
    <li><strong>Curriculum Graph:</strong> 5 engineering courses, <strong>24 concepts</strong> linked by a <strong>14-edge prerequisite DAG</strong>, and <strong>288 questions</strong> (12 per concept; difficulty 0.15&ndash;0.88, IRT discrimination <em>a</em> &sim; N(2.2, 0.2)).</li>
    <li><strong>Population &amp; Spiral Phases:</strong> <strong>25,000 simulated students</strong> (~1.49M interactions) across 3 tiers (25% struggling, 50% average, 25% advanced). Each student follows a 3-phase spiral: <em>Learn blocks</em> (4&ndash;6 Q/concept) &rarr; <em>Spaced interleaved review</em> (4% forgetting decay) &rarr; <em>Cumulative quiz</em> (6&ndash;12 mixed Qs).</li>
    <li><strong>Psychometric Dynamics:</strong> Combines <strong>IRT 2PL</strong> (with a 0.70&times; penalty per unmastered prerequisite), realistic human guessing (<em>g</em> = 0.12) and slip (<em>s</em> = 0.04) noise, and <strong>BKT</strong> latent mastery updates after every attempt.</li>
  </ul>
</div>

<div class="stage-card purple">
  <h3>Stage 2 — Sequence Encoding &amp; Leakage-Free Partitioning</h3>
  <ul>
    <li>Raw IDs are mapped via <code>keyid2idx.json</code> into sequential tuples <code>(q<sub>t</sub>, c<sub>t</sub>, r<sub>t</sub>)</code>, right-truncated to <code>maxlen = 120</code>, batch-padded, and paired with a strict causal target mask (steps 1&hellip;<em>L</em>&minus;1).</li>
    <li><strong>Strict Student-Level Split (Zero Leakage):</strong> 17,000 Train (85%), 3,000 Validation (15%), and <strong>5,000 unseen Test students</strong> (292,939 next-step target predictions).</li>
  </ul>
</div>

<div class="stage-card green">
  <h3>Stage 3 — Neural KT Architectures: Flagship AKT vs. DKT Baseline</h3>
  <ul>
    <li><strong>Optimized Flagship AKT (271,913 params, <em>d</em> = 128, 4 heads):</strong> Uses <em>Context-Aware Rasch Embeddings</em> (separating concept identity from question difficulty), <em>Question Context Self-Attention</em> with learnable logarithmic temporal decay + <em>Gated Residual Units (GLU)</em>, a <em>Knowledge Retriever Cross-Attention</em> block over past interactions, and a GELU FFN prediction head.</li>
    <li><strong>Baseline DKT (140,064 params):</strong> Classic 2-layer LSTM (hidden = 64, dropout = 0.2) encoding <code>(q<sub>t&minus;1</sub>, r<sub>t&minus;1</sub>, c<sub>t&minus;1</sub>)</code> and gathering next-question probabilities — providing a controlled architectural comparison on the exact same split.</li>
  </ul>
</div>

<div class="stage-card amber">
  <h3>Stage 4 — Training, Regularization &amp; Calibration Audit</h3>
  <ul>
    <li>Trained with Masked Binary Cross-Entropy (BCE), <strong>AdamW</strong> (lr = 10<sup>&minus;3</sup>, wd = 10<sup>&minus;4</sup>), <strong>CosineAnnealingLR</strong> (15 epochs), gradient clipping (&le; 1.0), and early stopping on Validation AUC.</li>
    <li><strong>Full-Coverage Test Results:</strong> AKT achieves <strong>0.8449 AUC</strong>, <strong>79.41% Acc</strong>, <strong>0.0134 ECE</strong>, <strong>0.1432 Brier</strong> (with zero overfitting gap vs. Val AUC 0.8455), outperforming DKT (0.8360 AUC, 78.54% Acc, 0.0158 ECE).</li>
  </ul>
</div>

<div class="stage-card red">
  <h3>Stage 5 — MC-Dropout Uncertainty &amp; Selective Prediction</h3>
  <ul>
    <li><strong>Stochastic Inference (<em>M</em> = 30 passes):</strong> Keeping <code>Dropout(p = 0.2)</code> active at inference produces 30 probability samples per item. Their mean <em>p&#772;</em> improves calibration (ECE &rarr; <strong>0.0046</strong>), while their variance &sigma;&sup2; measures epistemic uncertainty (benchmarked against BALD, Total Entropy, and Confidence Margin).</li>
    <li><strong>Decision Gate at 80% Coverage:</strong> Bottom 80% (low variance) trigger autonomous ZPD mastery updates (<strong>83.49% Acc [+4.01 pp]</strong>, <strong>0.8687 AUC [+2.31 pp]</strong>). Top 20% uncertain cases (<strong>2.22&times; higher error rate</strong>: 36.6% vs. 16.5%) safely defer to diagnostic probes, AI tutor hints, or teacher review.</li>
  </ul>
</div>

<!-- ==================== PAGE 2: FLOWCHART 1 (KT MODEL) ==================== -->
<div class="page-break"></div>
<h2>2. Flowchart 1 — Detailed KT Model &amp; Selective Prediction Pipeline</h2>
<div class="figure-wrap">
  <img src="{fc1_uri}" alt="KT Model Methodology Flowchart">
  <div class="caption">Figure A: Stage-by-stage Knowledge Tracing &amp; MC-Dropout Selective Prediction methodology (AKT flagship vs. DKT baseline).</div>
</div>

<!-- ==================== PAGE 3: FLOWCHART 2 (SYSTEM ARCHITECTURE) ==================== -->
<div class="page-break"></div>
<h2>3. Flowchart 2 — End-to-End Cognify System Architecture</h2>
<div class="figure-wrap">
  <img src="{fc2_uri}" alt="Cognify System Architecture Flowchart">
  <div class="caption">Figure B: Complete 4-layer Cognify GATE learning platform architecture with the KT Model integrated as a modular black-box service.</div>
</div>

<h3>System Layer Summary</h3>
<table>
  <thead>
    <tr><th style="width:22%;">Platform Layer</th><th style="width:28%;">Key Technologies</th><th>Primary Responsibilities</th></tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Layer 1: Client PWA</strong></td>
      <td>React 19, Vite 8, TypeScript, Tailwind, Zustand</td>
      <td>Role-gated UI (Student / Teacher / Admin) for NPTEL-style Learn courses, Adaptive/Mock Quizzes, streaming RAG AI Assistant, voice ASR/TTS, and Admin controls.</td>
    </tr>
    <tr>
      <td><strong>Layer 2: API Gateway</strong></td>
      <td>FastAPI, Pydantic v2, JWT + bcrypt, WebSockets</td>
      <td>REST <code>/api/v1/*</code> routes with SSE streaming, RBAC guards, per-user Claude rate limiting (20 req/min), and TCP-style ACK/retry WebSocket notifications.</td>
    </tr>
    <tr>
      <td><strong>Layer 3: Core Services</strong></td>
      <td>FastAPI Services, BackgroundTasks, PyMuPDF, MiniLM-L6-v2</td>
      <td>Learn &amp; Adaptive Quiz Engine interfacing with the modular <strong>KT &amp; Selective Prediction Module</strong>; async RAG ingestion &amp; vector retrieval; centralized <code>claude_client.py</code> &amp; Speech service.</td>
    </tr>
    <tr>
      <td><strong>Layer 4: Storage &amp; AI</strong></td>
      <td>SQLite / Supabase Postgres + pgvector (RLS), Disk JSON</td>
      <td>Versioned GATE course/quiz JSON banks (697 CS&ndash;OS Qs), HNSW vector index, user &amp; mastery state, Anthropic Claude &amp; ElevenLabs APIs, and trained KT checkpoints.</td>
    </tr>
  </tbody>
</table>

<!-- ==================== PAGE 4: ESSENTIAL MATHEMATICAL FORMULAS ==================== -->
<div class="page-break"></div>
<h2>4. Essential Mathematical Formulas Used</h2>

<h3>4.1 Synthetic Spiral Curriculum &amp; Psychometric Simulation</h3>
<div class="formula-grid">
  <div class="formula-card">
    <div class="formula-title">1. IRT 2PL True Knowledge Probability (with Prerequisite Penalty)</div>
    <div class="math-eq">
      <i>p</i><sub>know</sub> = &sigma;&thinsp;(<i>a</i><sub>q</sub> &middot; (logit(<i>L</i><sub>c</sub>) &middot; &gamma;<sub>prereq</sub> &minus; <i>d</i><sub>q</sub>)), &nbsp;&nbsp;
      where &gamma;<sub>prereq</sub> = 0.70<sup><i>k</i></sup>, &nbsp; <i>d</i><sub>q</sub> = 3(diff<sub>q</sub> &minus; 0.5)
    </div>
    <div class="formula-note"><em>L<sub>c</sub></em> &isin; (0,1): latent concept mastery; <em>a<sub>q</sub></em>: question discrimination; <em>k</em>: count of unmastered prerequisites (&lt; 0.50).</div>
  </div>

  <div class="formula-card">
    <div class="formula-title">2. Response Probability with Guessing &amp; Slip + BKT Mastery &amp; Forgetting Updates</div>
    <div class="math-eq">
      <i>P</i>(<i>r</i><sub>t</sub> = 1) = <i>g</i> + (1 &minus; <i>g</i> &minus; <i>s</i>) &middot; <i>p</i><sub>know</sub> &nbsp;&nbsp;(<i>g</i> = 0.12, <i>s</i> = 0.04)
      &nbsp;&nbsp;&nbsp;|&nbsp;&nbsp;&nbsp;
      <i>L</i><sub>c</sub><sup>(t+1)</sup> = <i>L</i><sub>c</sub><sup>(t)</sup> + (1 &minus; <i>L</i><sub>c</sub><sup>(t)</sup>)&eta;<sub>t</sub>, &nbsp; <i>L</i><sub>c</sub> &larr; 0.96&thinsp;<i>L</i><sub>c</sub>
    </div>
    <div class="formula-note">Models realistic lucky guesses (12%), careless slips (4%), per-attempt BKT learning gain &eta;<sub>t</sub>, and 4% between-phase forgetting decay.</div>
  </div>
</div>

<h3>4.2 Flagship AKT Architecture</h3>
<div class="formula-grid">
  <div class="formula-card">
    <div class="formula-title">3. Context-Aware Rasch Embeddings</div>
    <div class="math-eq">
      <b>q</b><sub>t</sub> = <b>e</b><sub>c<sub>t</sub></sub> + &mu;<sub>q<sub>t</sub></sub> &middot; <b>v</b><sub>q<sub>t</sub></sub>, &nbsp;&nbsp;&nbsp;&nbsp;
      <b>x</b><sub>t&minus;1</sub> = <b>q</b><sub>t&minus;1</sub> + <b>e</b><sub>r<sub>t&minus;1</sub></sub>
    </div>
    <div class="formula-note">Separates concept embedding <b>e</b><sub>c</sub> from scalar question difficulty &mu;<sub>q</sub> and question variation vector <b>v</b><sub>q</sub>; interactions add response embedding <b>e</b><sub>r</sub>.</div>
  </div>

  <div class="formula-card">
    <div class="formula-title">4. Causal Monotonic Attention with Learnable Logarithmic Temporal Decay</div>
    <div class="math-eq">
      Score<sub>i,j</sub><sup>(h)</sup> =
      <span class="frac"><span class="num"><b>Q</b><sub>i</sub><sup>(h)</sup> (<b>K</b><sub>j</sub><sup>(h)</sup>)<sup>T</sup></span><span class="den">&radic;<i>d</i><sub>h</sub></span></span>
      &minus; softplus(&theta;<sub>h</sub>) &middot; log(1 + |<i>i</i> &minus; <i>j</i>|) &nbsp;(<i>j</i> &le; <i>i</i>), &nbsp;&nbsp;
      Attn(<b>Q</b>, <b>K</b>, <b>V</b>) = softmax(Score)&thinsp;<b>V</b>
    </div>
    <div class="formula-note">Learnable per-head decay rate &theta;<sub>h</sub> down-weights older interactions logarithmically while the causal mask prevents future leakage.</div>
  </div>

  <div class="formula-card">
    <div class="formula-title">5. Gated Residual Unit (GLU)</div>
    <div class="math-eq">
      <b>g</b> = &sigma;(<b>W</b><sub>g</sub>[<b>x</b> &Vert; <b>r</b>] + <b>b</b><sub>g</sub>), &nbsp;&nbsp;&nbsp;&nbsp;
      <b>h</b> = LayerNorm(<b>g</b> &odot; <b>x</b> + (1 &minus; <b>g</b>) &odot; <b>r</b>)
    </div>
    <div class="formula-note">Adaptively blends retrieved attention context <b>x</b> with the residual representation <b>r</b> before layer normalization.</div>
  </div>
</div>

<h3>4.3 Training Loss, Calibration &amp; MC-Dropout Selective Prediction</h3>
<div class="formula-grid">
  <div class="formula-card">
    <div class="formula-title">6. Masked Binary Cross-Entropy (BCE) Loss, ECE &amp; Brier Score</div>
    <div class="math-eq">
      &#8466;<sub>BCE</sub> = &minus;<span class="frac"><span class="num">1</span><span class="den"><i>N</i></span></span>&sum;<sub>t=1</sub><sup>N</sup> [<i>r</i><sub>t</sub> log <i>p&#770;</i><sub>t</sub> + (1 &minus; <i>r</i><sub>t</sub>) log(1 &minus; <i>p&#770;</i><sub>t</sub>)]
      &nbsp;&nbsp;|&nbsp;&nbsp;
      ECE = &sum;<sub>b=1</sub><sup>B</sup> <span class="frac"><span class="num">|<i>B</i><sub>b</sub>|</span><span class="den"><i>N</i></span></span> |acc(<i>B</i><sub>b</sub>) &minus; conf(<i>B</i><sub>b</sub>)|
      &nbsp;&nbsp;|&nbsp;&nbsp;
      Brier = <span class="frac"><span class="num">1</span><span class="den"><i>N</i></span></span>&sum;<sub>t=1</sub><sup>N</sup> (<i>p&#770;</i><sub>t</sub> &minus; <i>r</i><sub>t</sub>)<sup>2</sup>
    </div>
    <div class="formula-note">Evaluated strictly over valid (unmasked) next-step predictions; ECE and Brier audit probability calibration reliability.</div>
  </div>

  <div class="formula-card">
    <div class="formula-title">7. MC-Dropout Predictive Mean &amp; Epistemic Variance (<em>M</em> = 30 Passes)</div>
    <div class="math-eq">
      <i>p&#772;</i><sub>t</sub> = <span class="frac"><span class="num">1</span><span class="den"><i>M</i></span></span>&sum;<sub>m=1</sub><sup>M</sup> <i>p</i><sub>t</sub><sup>(m)</sup>, &nbsp;&nbsp;&nbsp;&nbsp;
      &sigma;<sub>t</sub><sup>2</sup> = <span class="frac"><span class="num">1</span><span class="den"><i>M</i></span></span>&sum;<sub>m=1</sub><sup>M</sup> (<i>p</i><sub>t</sub><sup>(m)</sup> &minus; <i>p&#772;</i><sub>t</sub>)<sup>2</sup>
    </div>
    <div class="formula-note"><em>p</em><sub>t</sub><sup>(m)</sup> is the output of the <em>m</em>-th stochastic forward pass with Dropout(0.2) active; &sigma;<sub>t</sub><sup>2</sup> is the primary abstention signal.</div>
  </div>

  <div class="formula-card">
    <div class="formula-title">8. Total Predictive Entropy, BALD Epistemic Mutual Information &amp; Selective Gate</div>
    <div class="math-eq">
      <i>H</i>(<i>p&#772;</i><sub>t</sub>) = &minus;[<i>p&#772;</i><sub>t</sub> log <i>p&#772;</i><sub>t</sub> + (1 &minus; <i>p&#772;</i><sub>t</sub>) log(1 &minus; <i>p&#772;</i><sub>t</sub>)], &nbsp;&nbsp;
      BALD<sub>t</sub> = <i>H</i>(<i>p&#772;</i><sub>t</sub>) &minus; <span class="frac"><span class="num">1</span><span class="den"><i>M</i></span></span>&sum;<sub>m=1</sub><sup>M</sup> <i>H</i>(<i>p</i><sub>t</sub><sup>(m)</sup>)
    </div>
    <div class="math-eq">
      Action<sub>t</sub> = {{ Autonomous Update (<i>p&#772;</i><sub>t</sub>) if &sigma;<sub>t</sub><sup>2</sup> &le; &tau;<sub>80</sub> ; &nbsp; Defer / Abstain if &sigma;<sub>t</sub><sup>2</sup> &gt; &tau;<sub>80</sub> }}
      <br>
      Error Ratio = <span class="frac"><span class="num">Error Rate<sub>abstained</sub></span><span class="den">Error Rate<sub>kept</sub></span></span>
    </div>
    <div class="formula-note">At 80% coverage (&tau;<sub>80</sub> = 80th percentile of &sigma;<sup>2</sup>), Cognify AKT reaches 83.49% accuracy with a 2.22&times; error targeting ratio.</div>
  </div>
</div>

<!-- ==================== PAGE 5: BENCHMARK SUMMARY & PAPER JUSTIFICATION ==================== -->
<div class="page-break"></div>
<h2>5. Benchmark Results &amp; Justification for Paper Comparisons</h2>

<table>
  <thead>
    <tr>
      <th>Model / Benchmark</th>
      <th class="num-col">Params</th>
      <th class="num-col">Acc @100%</th>
      <th class="num-col">AUC @100%</th>
      <th class="num-col">ECE</th>
      <th class="num-col">Acc @80% (Lift)</th>
      <th class="num-col">AUC @80% (Lift)</th>
      <th class="num-col">Error Ratio</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Cognify AKT (Flagship)</strong></td>
      <td class="num-col">271,913</td>
      <td class="num-col">79.47%</td>
      <td class="num-col">0.8456</td>
      <td class="num-col">0.0046</td>
      <td class="num-col">83.49% (+4.01 pp)</td>
      <td class="num-col">0.8687 (+2.31 pp)</td>
      <td class="num-col"><strong>2.22&times;</strong></td>
    </tr>
    <tr>
      <td><strong>Cognify DKT (Baseline)</strong></td>
      <td class="num-col">140,064</td>
      <td class="num-col">78.50%</td>
      <td class="num-col">0.8359</td>
      <td class="num-col">0.0172</td>
      <td class="num-col">82.55% (+4.05 pp)</td>
      <td class="num-col">0.8506 (+1.46 pp)</td>
      <td class="num-col">2.16&times;</td>
    </tr>
    <tr>
      <td>Mitton et al. (2026) AKT (Eedi)</td>
      <td class="num-col">&mdash;</td>
      <td class="num-col">72.44%</td>
      <td class="num-col">0.7643</td>
      <td class="num-col">&mdash;</td>
      <td class="num-col">+2.3 to +3.0 pp*</td>
      <td class="num-col">+1.9 to +2.4 pp*</td>
      <td class="num-col">1.45&ndash;1.60&times;*</td>
    </tr>
    <tr>
      <td>Mitton et al. (2026) DKT (Eedi)</td>
      <td class="num-col">&mdash;</td>
      <td class="num-col">72.20%</td>
      <td class="num-col">0.7675</td>
      <td class="num-col">&mdash;</td>
      <td class="num-col">+2.3 to +3.0 pp*</td>
      <td class="num-col">+1.9 to +2.4 pp*</td>
      <td class="num-col">1.45&ndash;1.60&times;*</td>
    </tr>
  </tbody>
</table>
<p style="font-size:8.2pt; color:#64748b; margin-top:-6px;">
  *Reported selective-prediction ranges across KT architectures (AKT, DKT, SAKT) at 80% coverage on Eedi (~1.35M interactions) in Mitton et al. (2026), arXiv:2509.21514v4.
</p>

<div class="callout">
  <strong>Why This Comparison Is Scientifically Valid (and What It Does / Does Not Claim):</strong>
  <ul>
    <li><strong>Direct Protocol Alignment:</strong> Mitton et al. (2026) is the primary state-of-the-art study on <em>MC-Dropout selective prediction for Knowledge Tracing</em>. We mirror their exact evaluation suite: same model families (AKT &amp; DKT), same stochastic passes (<em>M</em> = 30), same 80% coverage operating point, and identical fairness, difficulty-targeting, and uncertainty-signal ablations at comparable scale (1.49M vs. ~1.35M interactions).</li>
    <li><strong>Controlled Internal Architectural Proof:</strong> On the exact same 1.49M split, Cognify AKT outperforms Piech et al.'s DKT LSTM baseline across AUC, Accuracy, ECE, Brier, and selective AUC lift — proving architectural gains independent of dataset properties.</li>
    <li><strong>Transparent Caveat (Different Datasets):</strong> Absolute scores on Cognify's synthetic benchmark are <em>not</em> claimed as beating Eedi directly, because Eedi contains real-world K-12 noise and class imbalance. Instead, the comparison provides <strong>directional &amp; behavioral validation</strong>: our pipeline reproduces every key theoretical finding from Mitton et al. — positive selective lift at 80% coverage, &gt;2&times; error concentration in deferred items, superiority of epistemic signals (MC Variance &amp; BALD) over total entropy/margin, and smooth uncertainty decay as student history grows.</li>
    <li><strong>Cold-Start Rationale:</strong> Validating on a psychometrically grounded (IRT 2PL + BKT + Prerequisite DAG + Spiral Forgetting) dataset verifies calibration and safe deferral <em>before</em> deploying to live GATE learners, while keeping the pipeline drop-in ready for real Cognify student logs.</li>
  </ul>
</div>

<div class="footer-note">
  Cognify &mdash; Knowledge Tracing &amp; System Architecture Reference Document &bull; Generated from repository codebase (branch <code>feat/kt-synthetic-selective-prediction</code>)
</div>

</body>
</html>
"""


def main():
    edge_exe = next((p for p in EDGE_CANDIDATES if os.path.exists(p)), None)
    if not edge_exe:
        raise FileNotFoundError("Microsoft Edge not found for headless PDF export.")

    fc1_uri = img_to_data_uri(FLOWCHART1_PNG)
    fc2_uri = img_to_data_uri(FLOWCHART2_PNG)
    html_content = build_html(fc1_uri, fc2_uri)

    with tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8") as tmp:
        tmp.write(html_content)
        tmp_html_path = tmp.name

    try:
        file_url = "file:///" + tmp_html_path.replace("\\", "/")
        cmd = [
            edge_exe,
            "--headless=new",
            "--disable-gpu",
            "--no-pdf-header-footer",
            f"--print-to-pdf={OUT_PDF}",
            file_url,
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        if res.returncode != 0 or not os.path.exists(OUT_PDF):
            raise RuntimeError(f"Edge PDF export failed (code {res.returncode}): {res.stderr}")
        size_kb = os.path.getsize(OUT_PDF) / 1024.0
        print(f"PDF generated successfully -> {OUT_PDF} ({size_kb:.1f} KB)")
    finally:
        if os.path.exists(tmp_html_path):
            os.remove(tmp_html_path)


if __name__ == "__main__":
    main()
