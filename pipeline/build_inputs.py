"""Stage 5 inputs for the in-browser engine.

  * web/data/base_candidates.json  every 1-degree land cell (Natural Earth, all-touched), with country code and name
  * web/data/corridors.json        copy of data/airspace/oceanic_corridors.json
  * web/data/winds.json            GFS forecast winds for the night (Open-Meteo), cached under data/raw/winds/

Winds: u/v at the cruise level (30 hPa ~ 24 km) and the refuel level (400 hPa), vertical shear 400->300 hPa (m/s per km,
using the standard-atmosphere heights of the two levels), and CAPE. If the download fails, the step stops with an error
rather than inventing a wind field.
"""
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import requests
from rasterio.features import rasterize
from rasterio.transform import from_origin

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.build_homes import load_countries, ne_code  # noqa: E402,F401
from pipeline.config import load_scenario, val  # noqa: E402

WEB = ROOT / "web/data"
RAW = ROOT / "data/raw/winds"
API = "https://api.open-meteo.com/v1/gfs"
# standard-atmosphere geopotential heights (m) of the pressure levels used
LEVEL_H = {30: 23850, 300: 9164, 400: 7185, 500: 5574}


def base_candidates(deg):
    countries, geoms = load_countries()
    n_r, n_c = int(180 / deg), int(360 / deg)
    ids = rasterize([(g, i + 1) for i, g in enumerate(geoms)], out_shape=(n_r, n_c),
                    transform=from_origin(-180, 90, deg, deg), fill=0, dtype="uint16", all_touched=True)
    rr, cc = np.nonzero(ids)
    out = []
    for r, c in zip(rr, cc):
        k = countries[int(ids[r, c])]
        out.append([round(90 - (r + 0.5) * deg, 3), round(-180 + (c + 0.5) * deg, 3), k["code"], k["name"]])
    return out


def fetch_winds(sc):
    w = sc["layers"]["weather"]
    lv_c, lv_r, lv_s = w["cruise_level_hpa"]["value"], w["refuel_level_hpa"]["value"], w["shear_upper_hpa"]["value"]
    g = w["grid_deg"]["value"]
    lats = np.arange(-80, 80 + 1e-9, g)
    lons = np.arange(-180, 180 - 1e-9, g)
    pts = [(la, lo) for la in lats for lo in lons]
    date0 = sc["delivery_window"]["date_local"]["value"]
    d0 = date0
    y, m, d = map(int, d0.split("-"))
    d2 = f"{y:04d}-{m:02d}-{d + 2:02d}"
    hourly = []
    for lv in sorted({lv_c, lv_r, lv_s}):
        hourly += [f"wind_speed_{lv}hPa", f"wind_direction_{lv}hPa"]
    hourly.append("cape")
    RAW.mkdir(parents=True, exist_ok=True)
    cache = RAW / f"gfs_{d0}_{g}deg.json"
    part = RAW / f"gfs_{d0}_{g}deg.partial.json"
    if not cache.exists():
        got = json.loads(part.read_text()) if part.exists() else {"fetched_utc": None, "data": []}
        B = 100
        for i in range(len(got["data"]), len(pts), B):
            chunk = pts[i:i + B]
            params = {"latitude": ",".join(f"{p[0]:.2f}" for p in chunk), "longitude": ",".join(f"{p[1]:.2f}" for p in chunk),
                      "hourly": ",".join(hourly), "start_date": d0, "end_date": d2, "wind_speed_unit": "ms", "timezone": "GMT"}
            for attempt in range(8):
                r = requests.get(API, params=params, timeout=60)
                if r.status_code == 200:
                    js = r.json()
                    break
                print(f"  HTTP {r.status_code} ({r.text[:120]}), waiting 65 s")
                time.sleep(65)
            else:
                raise SystemExit("Wind download failed; the weather layer needs real data (no fallback is invented).")
            got["data"] += js if isinstance(js, list) else [js]
            got["fetched_utc"] = got["fetched_utc"] or time.strftime("%Y-%m-%dT%H:%MZ", time.gmtime())
            part.write_text(json.dumps(got))
            print(f"  winds {len(got['data'])}/{len(pts)}")
            time.sleep(12)
        got["points"] = pts
        cache.write_text(json.dumps(got))
        part.unlink()
    data = json.loads(cache.read_text())
    times = data["data"][0]["hourly"]["time"][::3]  # every 3 h
    step = 3

    def uv(spd, dirn):  # meteorological direction: where the wind blows FROM
        s, a = np.asarray(spd, float), np.radians(np.asarray(dirn, float))
        return -s * np.sin(a), -s * np.cos(a)

    nt, nlat, nlon = len(times), len(lats), len(lons)
    out = {k: np.zeros((nt, nlat, nlon)) for k in ("uc", "vc", "ur", "vr", "shear", "cape")}
    for k, p in enumerate(data["data"]):
        i, j = divmod(k, nlon)
        h = p["hourly"]
        fill = lambda arr: np.nan_to_num(np.asarray([np.nan if x is None else x for x in arr], float)[::step])  # noqa: E731
        uc, vc = uv(fill(h[f"wind_speed_{lv_c}hPa"]), fill(h[f"wind_direction_{lv_c}hPa"]))
        ur, vr = uv(fill(h[f"wind_speed_{lv_r}hPa"]), fill(h[f"wind_direction_{lv_r}hPa"]))
        us, vs = uv(fill(h[f"wind_speed_{lv_s}hPa"]), fill(h[f"wind_direction_{lv_s}hPa"]))
        dz_km = (LEVEL_H[lv_s] - LEVEL_H[lv_r]) / 1000
        out["uc"][:, i, j], out["vc"][:, i, j] = uc, vc
        out["ur"][:, i, j], out["vr"][:, i, j] = ur, vr
        out["shear"][:, i, j] = np.hypot(us - ur, vs - vr) / dz_km
        out["cape"][:, i, j] = fill(h["cape"])
    base = sc_time_base(sc)
    t_min = [(np.datetime64(t) - np.datetime64(base)) / np.timedelta64(1, "m") for t in times]
    return {
        "source": f"GFS forecast via Open-Meteo ({API}), fetched {data['fetched_utc']}. u east, v north, m/s.",
        "levels_hpa": {"cruise": lv_c, "refuel": lv_r, "shear_upper": lv_s},
        "lat0": float(lats[0]), "lon0": float(lons[0]), "dlat": g, "dlon": g, "nlat": nlat, "nlon": nlon,
        "t_min": [float(x) for x in t_min], "times_utc": times,
        **{k: np.round(v, 1).ravel().tolist() for k, v in out.items()},
    }


def sc_time_base(sc):
    meta = json.loads((WEB / "records_meta.json").read_text())
    return meta["time_base_utc"].replace("Z", "")


def main():
    sc = load_scenario()
    t0 = time.time()
    cands = base_candidates(val(sc, "bases.candidate_deg"))
    (WEB / "base_candidates.json").write_text(json.dumps({"deg": val(sc, "bases.candidate_deg"), "cells": cands}, separators=(",", ":")))
    print(f"{len(cands):,} base candidates ({time.time() - t0:.0f}s)")
    cor = json.loads((ROOT / val(sc, "layers.airspace.corridors_file")).read_text())
    (WEB / "corridors.json").write_text(json.dumps(cor, separators=(",", ":")))
    print(f"{len(cor['corridors'])} corridors")
    w = fetch_winds(sc)
    (WEB / "winds.json").write_text(json.dumps(w, separators=(",", ":")))
    uc = np.array(w["uc"])
    print(f"winds: {len(w['t_min'])} times x {w['nlat']}x{w['nlon']}, cruise |u| max {np.abs(uc).max():.0f} m/s, "
          f"shear max {max(w['shear']):.1f} m/s/km, CAPE max {max(w['cape']):.0f} ({time.time() - t0:.0f}s)")


if __name__ == "__main__":
    main()
