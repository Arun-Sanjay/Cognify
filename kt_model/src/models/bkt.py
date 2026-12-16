"""Per-concept BKT with train-only maximum likelihood estimation."""
import numpy as np
from numba import njit
from scipy.optimize import minimize


@njit
def step(mastery, response, learn, guess, slip):
    correct = mastery * (1 - slip) + (1 - mastery) * guess
    posterior = (mastery * (1 - slip) / correct if response
                 else mastery * slip / (1 - correct))
    return correct, posterior + (1 - posterior) * learn


@njit
def negative_log_likelihood(params, observations):
    prior, learn, guess, slip_fraction = params
    slip = (1 - guess) * slip_fraction
    loss = 0.
    mastery = prior
    for response in observations:
        if response == -1:
            mastery = prior
        else:
            correct, mastery = step(mastery, response, learn, guess, slip)
            loss -= np.log(correct if response else 1 - correct)
    return loss


class BKT:
    def __init__(self, num_concepts):
        self.num_concepts = num_concepts
        self.parameters = {}

    def fit(self, students, seed=42):
        observations = [[] for _ in range(self.num_concepts)]
        for _, _, concepts, responses in students:
            for concept in set(concepts):
                observations[concept].append(-1)
            for concept, response in zip(concepts, responses):
                observations[concept].append(response)
        rng = np.random.default_rng(seed)
        for concept, responses in enumerate(observations):
            if not responses:
                raise ValueError(f"No training observations for concept {concept}")
            values = np.asarray(responses, dtype=np.int8)
            starts = [[.3, .12, .2, .12], *rng.uniform(.05, .6, (4, 4))]
            fits = [minimize(negative_log_likelihood, start, args=(values,),
                             method="L-BFGS-B", bounds=[(.0001, .9999)] * 4,
                             options={"maxiter": 100, "ftol": 1e-9}) for start in starts]
            prior, learn, guess, slip_fraction = min(fits, key=lambda fit: fit.fun).x
            self.parameters[concept] = (prior, learn, guess, (1 - guess) * slip_fraction)
        return self

    def predict(self, students):
        for _, _, concepts, responses in students:
            state = {}
            for index, (concept, response) in enumerate(zip(concepts, responses)):
                prior, learn, guess, slip = self.parameters[concept]
                probability, state[concept] = step(state.get(concept, prior), response, learn, guess, slip)
                if index:
                    yield probability
