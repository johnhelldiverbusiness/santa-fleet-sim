import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("serve", ROOT / "serve.py")
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)


def test_other_computers_only_get_the_page():
    ok = lambda p: serve.shared(ROOT / p, ROOT)
    assert ok("web/index.html") and ok("web/js/app.js") and ok("web") and ok("scenario.json")
    assert not any(ok(p) for p in (".git/config", "serve.py", "web/../serve.py", ".venv/bin/python", "web/.env", "", "webx/a"))


def hours(start, n, gust=10.0):
    t = [f"{start}T{h:02d}:00" for h in range(n)]
    return {"time": t, **{k: [1.0] * n for k in serve.NOW}, "wind_gusts_10m": [gust] * n, "snowfall": [0.0] * n}


def met(symbol="rain", start="2026-12-24T12:00:00Z", **now):
    d = {"air_temperature": -3.0, "dew_point_temperature": -4.0, "wind_speed": 10.0, "wind_from_direction": 90.0, "cloud_area_fraction_low": 80.0} | now
    step = lambda t, k: {"time": t, "data": {"instant": {"details": d}, k: {"summary": {"symbol_code": symbol}, "details": {"precipitation_amount": 6.0}}}}
    return {"properties": {"timeseries": [step(start, "next_1_hours"), step("2026-12-24T13:00:00Z", "next_6_hours"), step("2026-12-24T19:00:00Z", "next_6_hours")]}}


def test_met_norway_in_the_shape_of_open_meteo():
    h = serve.met_hours(met("snow"), "2026-12-24", "2026-12-24")
    assert h["time"] == [f"2026-12-24T{x:02d}:00" for x in range(12, 20)]  # one hour, six repeated, the last
    assert h["snowfall"][0] == pytest.approx(4.2) and h["snowfall"][1] == pytest.approx(0.7)
    assert h["wind_speed_10m"][0] == 19.4 and h["wind_gusts_10m"][0] == 29.2 and h["visibility"][0] is None
    assert {len(v) for v in h.values()} == {8} and set(h) == {"time", "snowfall", *serve.NOW}
    codes = {"clearsky_day": 0, "partlycloudy_night": 2, "cloudy": 3, "fog": 45, "lightrain": 61, "heavysnow": 75, "rainshowers_day": 80, "heavyrainandthunder": 95}
    assert {k: serve.wmo(k) for k in codes} == codes


def test_days_to_ask_for():
    d = serve.datetime
    assert serve.span(d(2026, 11, 3).date()) == ("2026-11-03", "2026-11-04")
    assert serve.span(d(2026, 12, 22).date()) == ("2026-12-22", "2026-12-26")
    assert serve.span(d(2026, 12, 25).date()) == ("2026-12-23", "2026-12-26")


def test_weather_falls_back_in_order(tmp_path, monkeypatch):
    monkeypatch.setattr(serve, "SAVED", tmp_path / "live" / "weather.json")
    q = {"lat": ["1.00,2.00"], "lon": ["3.00,4.00"], "start": ["2026-12-24"], "end": ["2026-12-24"]}
    down = lambda *a, **k: (_ for _ in ()).throw(TimeoutError("slow"))
    monkeypatch.setattr(serve, "open_meteo", down)
    monkeypatch.setattr(serve, "get", down)
    with pytest.raises(OSError):
        serve.weather(q)
    monkeypatch.setattr(serve, "get", lambda url, **k: met())  # nothing saved yet: the second source
    assert serve.weather(q)["source"] == "MET NORWAY" and not serve.SAVED.exists()
    good = [{"now": {}, "hourly": hours("2026-12-24", 24, 60.0)}] * 2
    monkeypatch.setattr(serve, "open_meteo", lambda *a: good)
    assert serve.weather(q)["source"] == "OPEN-METEO" and serve.SAVED.exists()
    monkeypatch.setattr(serve, "open_meteo", down)
    w = serve.weather(q)  # a copy a moment old comes before the second source
    assert w["saved"] and w["source"] == "OPEN-METEO" and w["places"][1]["now"]["wind_gusts_10m"] == 60.0
    old = serve.saved()
    old[0]["body"]["as_of"] -= 5 * 3600
    serve.SAVED.write_text(serve.json.dumps(old))
    w = serve.weather(q)  # an old one after it, but it still gives the hours already past
    h = w["places"][0]["hourly"]
    assert w["source"] == "MET NORWAY" and h["time"][0] == "2026-12-24T00:00" and h["time"] == sorted(set(h["time"]))
    assert h["wind_gusts_10m"][0] == 60.0 and h["wind_gusts_10m"][12] == 29.2
    monkeypatch.setattr(serve, "get", down)
    assert serve.weather(q)["saved"]


def test_home_is_never_written_to_disk(tmp_path, monkeypatch):
    monkeypatch.setattr(serve, "SAVED", tmp_path / "weather.json")
    monkeypatch.setattr(serve, "open_meteo", lambda *a: [{"now": {}, "hourly": hours("2026-12-24", 24)}])
    assert serve.spot({"lat": ["38.7"], "lon": ["-9.1"]})["places"] and not serve.SAVED.exists()
    with pytest.raises(ValueError):
        serve.spot({"lat": ["1,2"], "lon": ["1,2"]})
