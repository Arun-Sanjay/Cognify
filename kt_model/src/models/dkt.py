import torch
from torch import nn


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

    def forward(self, q, c, r, *, logits=False):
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
        all_logits = self.fc_out(h)

        # Target questions to evaluate at steps 1 to T-1
        next_q = q[:, 1:].unsqueeze(-1)
        # Gather predictions for the actual questions answered at next step
        output = torch.gather(all_logits, dim=2, index=next_q).squeeze(-1)
        return output if logits else output.sigmoid()
