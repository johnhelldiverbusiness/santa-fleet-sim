"""Route-optimisation tests: 2-opt never worsens nearest neighbour, finds the optimum on a grid, open path cut."""
import math
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pipeline.build_routes import R_KM, arc_km, nn_tour, open_path, two_opt, unit_vec  # noqa: E402


def tour_len(P, t, closed=True):
    q = np.roll(t, -1) if closed else t[1:]
    p = t if closed else t[:-1]
    return arc_km(P[p], P[q]).sum()


def test_arc_km_quarter_circle():
    a, b = unit_vec(np.array([0.0]), np.array([0.0])), unit_vec(np.array([90.0]), np.array([0.0]))
    assert arc_km(a, b)[0] == pytest.approx(math.pi / 2 * R_KM)


def test_two_opt_visits_all_and_improves_random():
    rng = np.random.default_rng(1)
    lat, lon = rng.uniform(-10, 10, 400), rng.uniform(-10, 10, 400)
    P = unit_vec(lat, lon)
    nn = nn_tour(P)
    assert sorted(nn.tolist()) == list(range(400))
    opt = two_opt(P, nn, 10)
    assert sorted(opt.tolist()) == list(range(400))
    assert tour_len(P, opt) <= tour_len(P, nn) + 1e-9
    # BHH sanity: random uniform points, tour ~ 0.7124 sqrt(n A); 2-opt is typically within ~5-10% above
    side = 20 * 111.32
    assert tour_len(P, opt) / (0.7124 * math.sqrt(400 * side * side)) == pytest.approx(1.0, abs=0.2)


def test_two_opt_on_grid_reaches_optimum():
    # 10 x 10 grid with 0.1 deg spacing near the equator: the optimal closed tour has length 100 x spacing
    g = np.array([(i, j) for i in range(10) for j in range(10)], float) * 0.1
    P = unit_vec(g[:, 0], g[:, 1])
    rng = np.random.default_rng(2)
    t = two_opt(P, rng.permutation(100), 12)
    spacing = 0.1 * math.pi / 180 * R_KM
    assert tour_len(P, t) <= 100 * spacing * 1.10  # 2-opt local optimum: within 10% of the true optimum


def test_open_path_cuts_longest_edge():
    lat = np.array([0, 0, 0, 0, 0.0])
    lon = np.array([0, 1, 2, 3, 20.0])
    P = unit_vec(lat, lon)
    path = open_path(P, np.array([0, 1, 2, 3, 4]))
    assert tour_len(P, path, closed=False) == pytest.approx(tour_len(P, np.array([0, 1, 2, 3, 4])) - arc_km(P[[4]], P[[0]])[0])
