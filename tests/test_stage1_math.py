"""Stage 1 math tests: units, sphere distance, time zones at the Date Line, delivery windows."""
import math
import sys
from datetime import datetime
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pipeline import units  # noqa: E402
from pipeline.config import hhmm_to_minutes, load_scenario, val  # noqa: E402
from pipeline.geo import R_EARTH, delivery_window_utc, haversine_m, utc_offset_minutes  # noqa: E402


# ---------- unit conversions
def test_exact_definitions():
    assert units.ft_to_m(80000) == pytest.approx(24384.0)
    assert units.m_to_ft(7620) == pytest.approx(25000.0, abs=0.01)
    assert units.kt_to_ms(1) == pytest.approx(0.514444, rel=1e-6)
    assert units.ms_to_kmh(100) == pytest.approx(360.0)
    assert units.ms_to_mph(44.704) == pytest.approx(100.0)
    assert units.km_to_mi(1.609344) == pytest.approx(1.0)
    assert units.kg_to_lb(1) == pytest.approx(2.20462262)
    assert units.k_to_c(273.15) == 0
    assert units.k_to_f(373.15) == pytest.approx(212.0)


def test_round_trips():
    for x in (0.0, 1.0, 123.456, 24000.0):
        assert units.ft_to_m(units.m_to_ft(x)) == pytest.approx(x)
        assert units.kt_to_ms(units.ms_to_kt(x)) == pytest.approx(x)


# ---------- distance on a sphere
def test_haversine_known():
    # quarter meridian: pole to equator
    assert haversine_m(90, 0, 0, 0) == pytest.approx(math.pi / 2 * R_EARTH)
    # one degree of longitude on the equator
    assert haversine_m(0, 0, 0, 1) == pytest.approx(2 * math.pi * R_EARTH / 360)
    # antipodes
    assert haversine_m(10, 20, -10, -160) == pytest.approx(math.pi * R_EARTH)
    # zero
    assert haversine_m(51.5, -0.1, 51.5, -0.1) == 0


def test_haversine_across_date_line():
    # 179.5E to 179.5W on the equator is 1 degree, not 359
    assert haversine_m(0, 179.5, 0, -179.5) == pytest.approx(2 * math.pi * R_EARTH / 360)


def test_haversine_city_pair():
    # London Heathrow - New York JFK, reference great-circle ~5,540 km (sphere vs ellipsoid < 0.5%)
    d = haversine_m(51.4700, -0.4543, 40.6413, -73.7781) / 1000
    assert d == pytest.approx(5540, rel=0.005)


# ---------- time zones (Dec 2026 rules)
XMAS_EVE_22 = datetime(2026, 12, 24, 22, 0)


@pytest.mark.parametrize("tz,expected_h", [
    ("Pacific/Kiritimati", 14.0),     # first place to reach 22:00
    ("Pacific/Chatham", 13.75),       # +12:45 standard, +13:45 summer (Dec = summer)
    ("Pacific/Auckland", 13.0),       # NZDT
    ("Australia/Adelaide", 10.5),     # ACDT half-hour
    ("Asia/Kolkata", 5.5),
    ("Asia/Kathmandu", 5.75),         # 45-minute zone
    ("Australia/Eucla", 8.75),        # unofficial 45-minute zone
    ("America/St_Johns", -3.5),
    ("Pacific/Marquesas", -9.5),
    ("Pacific/Pago_Pago", -11.0),     # American Samoa, last inhabited
    ("Etc/GMT+12", -12.0),            # Baker/Howland Island ocean zone (sign is inverted in Etc names)
])
def test_offsets(tz, expected_h):
    assert utc_offset_minutes(tz, XMAS_EVE_22) == expected_h * 60


def test_date_line_neighbours():
    # Samoa (Apia, +13) and American Samoa (Pago Pago, -11) are ~120 km apart but 24 h apart in clock time.
    apia = utc_offset_minutes("Pacific/Apia", XMAS_EVE_22)
    pago = utc_offset_minutes("Pacific/Pago_Pago", XMAS_EVE_22)
    assert apia - pago == 24 * 60


# ---------- delivery windows
def test_window_kiritimati_opens_first():
    s, e, _, _ = delivery_window_utc("Pacific/Kiritimati", "2026-12-24", 22 * 60, 5 * 60)
    assert s == 8 * 60                 # 2026-12-24 08:00 UTC
    assert e - s == 7 * 60


def test_window_pago_pago_closes_late():
    s, e, _, _ = delivery_window_utc("Pacific/Pago_Pago", "2026-12-24", 22 * 60, 5 * 60)
    assert e == 24 * 60 + 16 * 60      # 2026-12-25 16:00 UTC


def test_window_span_populated_is_32h():
    # hand calculation: +14 opens at 08:00 UTC 24th, -11 closes at 16:00 UTC 25th => 32 h
    s, _, _, _ = delivery_window_utc("Pacific/Kiritimati", "2026-12-24", 22 * 60, 5 * 60)
    _, e, _, _ = delivery_window_utc("Pacific/Pago_Pago", "2026-12-24", 22 * 60, 5 * 60)
    assert (e - s) / 60 == 32


def test_window_wraps_only_when_end_before_start():
    s, e, _, _ = delivery_window_utc("UTC", "2026-12-24", 1 * 60, 4 * 60)   # same night, 01:00-04:00
    assert (s, e) == (60, 240)


def test_config_values_have_units():
    sc = load_scenario()

    def walk(node, path=""):
        if isinstance(node, dict) and "value" in node:
            assert "unit" in node and "note" in node, path
            return
        if isinstance(node, dict):
            for k, v in node.items():
                if not k.startswith("_"):
                    walk(v, f"{path}.{k}")
    walk(sc)
    assert hhmm_to_minutes(val(sc, "delivery_window.local_start")) == 22 * 60
