import math

import torch
from torch import nn
from torch.nn import functional as F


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

    def forward(self, q, k, v, causal_mask=None, edge_mask=None, edge_bias=None):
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

        if edge_mask is not None:
            scores = scores + edge_mask[:, None, :, :] * edge_bias[None, :, None, None]
        if causal_mask is not None:
            scores = scores.masked_fill(causal_mask.view(1, 1, tgt_len, src_len), -1e9)

        attn_weights = F.softmax(scores, dim=-1)
        attn_weights = self.dropout(attn_weights)

        context = torch.matmul(attn_weights, V)
        context = context.transpose(1, 2).contiguous().view(bsz, tgt_len, self.d_model)
        return self.out_proj(context)

class AKT(nn.Module):
    """Context-Aware Attentive KT with Gated Residuals."""
    def __init__(self, num_q, num_c, d_model=128, num_heads=4, dropout=0.2, *, item_bias=False, history_features=False, prerequisites=None):
        super().__init__()
        self.num_q = num_q
        self.num_c = num_c
        self.d_model = d_model
        self.register_buffer("prerequisites", prerequisites, persistent=False)
        self.prerequisite_bias = nn.Parameter(torch.zeros(num_heads)) if prerequisites is not None else None

        # Rasch embeddings
        self.concept_emb = nn.Embedding(num_c, d_model)
        self.question_emb = nn.Embedding(num_q, d_model)
        self.difficulty_scalar = nn.Embedding(num_q, 1)
        self.response_emb = nn.Embedding(2, d_model)
        self.item_bias = nn.Embedding(num_q, 1) if item_bias else None
        self.history_bias = nn.Linear(3, 1, bias=False) if history_features else None
        if self.item_bias is not None:
            nn.init.zeros_(self.item_bias.weight)
        if self.history_bias is not None:
            nn.init.zeros_(self.history_bias.weight)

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
        )

    def forward(self, q, c, r, *, logits=False):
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
        edge_mask = None
        if self.prerequisites is not None:
            edge_mask = self.prerequisites[c[:, None, :-1], c[:, 1:, None]]
        retrieved = self.knowledge_retriever(
            q_ctx, interaction_feat, interaction_feat, causal_mask=causal_mask,
            edge_mask=edge_mask, edge_bias=self.prerequisite_bias,
        )
        retrieved = self.gate2(retrieved, q_ctx)

        combined = torch.cat([target_q_feat, retrieved], dim=-1)
        output = self.ffn(combined).squeeze(-1)
        if self.item_bias is not None:
            output = output + self.item_bias(q[:, 1:]).squeeze(-1)
        if self.history_bias is not None:
            same = (c[:, 1:, None] == c[:, None, :-1]) & ~causal_mask
            prior_count = same.sum(dim=-1)
            prior_correct = (same * hist_r[:, None, :]).sum(dim=-1)
            indices = torch.arange(1, seq_len, device=q.device)
            last = (same * indices).amax(dim=-1)
            features = torch.stack((prior_count.float().log1p(),
                                    (prior_correct + 1) / (prior_count + 2),
                                    (indices + 1 - last).float().log1p()), dim=-1)
            output = output + self.history_bias(features).squeeze(-1)
        return output if logits else output.sigmoid()
