"""Fuel model tests: closed forms vs numerical integration, SR-71 calibration, refuel cycle bookkeeping."""
import math
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pipeline.config import load_scenario  # noqa: E402
from pipeline.fuel import G, JetModel, accelerate, cruise_burn_kg_s, energy_height, glide, sr71_reference_burn_kg_h  # noqa: E402

SC = load_scenario()


def test_burn_formula_units():
    # 50 t, L/D 5, Mach-6-ish 1786 m/s, eta 0.42, LHV 43.5 MJ/kg -> ~9.6 kg/s
    b = cruise_burn_kg_s(50000, 5, 0.42, 1786, 43.5e6)
    assert b == pytest.approx(50000 * G * 1786 / (5 * 0.42 * 43.5e6))
    assert 9 < b < 10.5


def test_energy_height():
    assert energy_height(1000, 0) == 1000
    assert energy_height(0, math.sqrt(2 * G * 500)) == pytest.approx(500)


def _integrate(e0, e1, rate, dt=0.01):
    """Numerical integration of dE/dt = rate(V) with V = sqrt(2 g E)."""
    e, t, x = e0, 0.0, 0.0
    sgn = 1 if e1 > e0 else -1
    while (e - e1) * sgn < 0:
        v = math.sqrt(2 * G * e)
        e += rate(v) * dt
        x += v * dt
        t += dt
    return t, x


def test_glide_matches_integration():
    t, d = glide(150000, 10000, 6)
    ti, di = _integrate(150000, 10000, lambda v: -v / 6)
    assert t == pytest.approx(ti, rel=1e-3)
    assert d == pytest.approx(di, rel=1e-3)


def test_accel_matches_integration():
    t, d = accelerate(10000, 150000, 0.12)
    ti, di = _integrate(10000, 150000, lambda v: 0.12 * v)
    assert t == pytest.approx(ti, rel=1e-3)
    assert d == pytest.approx(di, rel=1e-3)


def test_sr71_calibration_inside_published_range():
    r = SC["fleet"]["sr71_reference"]
    b = sr71_reference_burn_kg_h(SC)
    assert r["published_burn_low_kg_h"]["value"] <= b <= r["published_burn_high_kg_h"]["value"]


def test_cycle_bookkeeping():
    m = JetModel(SC)
    c = m.cycle()
    # arrives at contact with exactly the reserve, leaves full, rejoins cruise with full minus climb fuel
    assert m.bingo - c["descent_kg"] - c["join_kg"] == pytest.approx(m.reserve)
    assert c["fuel_after_kg"] == pytest.approx(m.usable - c["climb_kg"])
    assert c["transfer_kg"] == pytest.approx(m.usable - m.reserve + c["contact_kg"])
    assert c["total_s"] == pytest.approx(c["descent_s"] + c["join_s"] + c["contact_s"] + c["climb_s"])
    # contact obeys both the brief's 10 min minimum and the boom rate
    assert c["contact_s"] >= 600
    assert c["transfer_kg"] <= m.boom_rate * c["contact_s"] + 1e-6
    assert c["cruise_between_s"] > 0
