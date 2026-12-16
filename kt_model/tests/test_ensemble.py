import numpy as np
import pytest

from ensemble import fit, predict


def test_weighted_ensemble_discounts_inverted_predictions():
    x = np.array([[.9, .1], [.1, .9], [.8, .2], [.2, .8]])
    params = fit("weighted", x, np.array([1, 0, 1, 0]))
    assert params["weights"] == pytest.approx([1., 0.], abs=1e-6)
    np.testing.assert_allclose(predict(params, x), x[:, 0])


def test_logistic_stacking_accepts_extreme_probabilities():
    x = np.array([[1., .4], [0., .6], [.8, .2], [.2, .8]])
    params = fit("stack", x, np.array([1, 0, 1, 0]))
    p = predict(params, x)
    assert np.all((p > 0) & (p < 1))
    assert p[0] > p[1]
