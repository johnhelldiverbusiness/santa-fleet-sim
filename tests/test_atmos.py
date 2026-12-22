"""ISA checks against the US Standard Atmosphere 1976 tables (geometric altitude)."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pipeline.atmos import isa, tas_from_mach  # noqa: E402


@pytest.mark.parametrize("z,T,p,rho,a", [
    (0, 288.15, 101325.0, 1.2250, 340.294),
    (11000, 216.774, 22699.9, 0.36480, 295.154),   # just below the tropopause (geometric 11 km)
    (20000, 216.650, 5529.3, 0.088910, 295.069),
    (24000, 220.560, 2971.7, 0.046938, 297.721),
    (30000, 226.509, 1197.0, 0.018410, 301.709),
])
def test_ussa1976_table(z, T, p, rho, a):
    s = isa(z)
    assert s["T"] == pytest.approx(T, abs=0.02)
    assert s["p"] == pytest.approx(p, rel=2e-4)
    assert s["rho"] == pytest.approx(rho, rel=2e-4)
    assert s["a"] == pytest.approx(a, abs=0.02)


def test_mach6_at_24km_is_not_sea_level_mach():
    v = tas_from_mach(6, 24000)
    assert v == pytest.approx(1786.3, abs=0.5)        # ~6,431 km/h
    assert v < 6 * 340.294                             # sea-level Mach would overstate by 14%
