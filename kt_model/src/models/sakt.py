"""Question-level Self-Attentive Knowledge Tracing."""
import torch
from torch import nn


class SAKT(nn.Module):
    def __init__(self, num_q, width=128, heads=4, dropout=.2, maxlen=120):
        super().__init__()
        self.num_q = num_q
        self.interaction = nn.Embedding(2 * num_q, width)
        self.question = nn.Embedding(num_q, width)
        self.position = nn.Embedding(maxlen, width)
        self.attention = nn.MultiheadAttention(width, heads, dropout=dropout, batch_first=True)
        self.attention_norm = nn.LayerNorm(width)
        self.output_norm = nn.LayerNorm(width)
        self.feedforward = nn.Sequential(nn.Linear(width, 2 * width), nn.GELU(),
                                         nn.Dropout(dropout), nn.Linear(2 * width, width))
        self.dropout = nn.Dropout(dropout)
        self.output = nn.Linear(width, 1)

    def forward(self, q, c, r, *, logits=False):
        positions = torch.arange(q.shape[1] - 1, device=q.device)
        history = self.interaction(q[:, :-1] + self.num_q * r[:, :-1]) + self.position(positions)
        target = self.question(q[:, 1:])
        # Column t stores response t, while row t predicts response t+1.
        causal_mask = positions[None, :] > positions[:, None]
        attended = self.attention(target, history, history, attn_mask=causal_mask, need_weights=False)[0]
        latent = self.attention_norm(target + self.dropout(attended))
        latent = self.output_norm(latent + self.dropout(self.feedforward(latent)))
        output = self.output(latent).squeeze(-1)
        return output if logits else output.sigmoid()
