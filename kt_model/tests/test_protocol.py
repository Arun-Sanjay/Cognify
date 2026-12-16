import numpy as np
import pytest
import torch

from data import collate, load_data
from models.akt import AKT
from models.bkt import BKT, step
from models.dkt import DKT
from models.sakt import SAKT


def test_fixed_split():
    split, mapping, _, _ = load_data()
    assert [len(rows) for rows in split.values()] == [17000, 3000, 5000]
    assert [sum(len(row[3]) - 1 for row in rows) for rows in split.values()] == [996759, 176330, 292939]
    assert [len(ids) for ids in mapping.values()] == [288, 24]


@pytest.mark.parametrize("model", [
    AKT(6, 3, d_model=8, item_bias=True, history_features=True,
        prerequisites=torch.triu(torch.ones(3, 3, dtype=torch.bool), diagonal=1)),
    DKT(6, 3, d_model=8, hidden_dim=8), SAKT(6, width=8),
])
def test_causal_shift_and_padding(model):
    torch.set_num_threads(2)
    model.eval()
    original = ("a", [0, 1, 2, 3], [0, 0, 1, 1], [1, 1, 0, 1])
    changed = ("a", [0, 1, 2, 3], [0, 0, 1, 1], [1, 0, 1, 0])
    longer = ("b", [0] * 7, [0] * 7, [0] * 7)
    with torch.no_grad():
        q, c, r, mask = collate([original])
        expected = model(q, c, r)[mask]
        q, c, r, mask = collate([original, longer])
        torch.testing.assert_close(model(q, c, r)[0][mask[0]], expected)
        q, c, r, _ = collate([changed])
        torch.testing.assert_close(model(q, c, r)[0, :1], expected[:1])


def test_bkt_predicts_before_update_and_resets_state():
    prior, update = step(.4, 1, .1, .2, .1)
    assert prior == pytest.approx(.48)
    assert update == pytest.approx(.775)
    model = BKT(2)
    model.parameters = {0: (.4, .1, .2, .1), 1: (.4, .1, .2, .1)}
    row = ("student", [0, 1, 0], [0, 1, 0], [1, 0, 0])
    np.testing.assert_allclose(list(model.predict([row, row])), [.48, .7425, .48, .7425])
