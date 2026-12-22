"""Stage 1 pipeline: population + age + time zones -> homes to visit per grid cell.

Inputs (data/raw):
  ghs/*.tif                 GHS-POP 2025, 30 arcsec, EPSG:4326
  tz/combined-with-oceans.json   timezone-boundary-builder polygons
  ne/ne_10m_admin_0_countries.shp   Natural Earth admin-0
  data/processed/age_by_country.json   from fetch_age.py

Every 30" population pixel is tagged with its time zone and country at full resolution, then summed
into (grid cell, time zone, country) records. A cell on a border therefore keeps the correct split.

Outputs:
  web/data/records.bin   struct-of-arrays, little endian (layout in records_meta.json)
  web/data/records_meta.json   zones (with UTC windows), countries (region, child share), layout
  web/data/summary.json   headline stats, computed delivery window, homes by UTC offset
  web/data/borders.json   simplified country outlines for the globe
"""
import glob
import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import rasterio
import shapefile  # pyshp
from rasterio.features import rasterize
from rasterio.windows import Window
from scipy.ndimage import distance_transform_edt
from shapely.geometry import box, shape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.config import hhmm_to_minutes, load_scenario, val  # noqa: E402
from pipeline.geo import delivery_window_utc  # noqa: E402

RAW = ROOT / "data/raw"
WEB = ROOT / "web/data"
STRIP_ROWS = 600  # 5 degrees of 30" pixels per strip

# Natural Earth codes that differ from World Bank ISO3 codes (data mapping, not a tunable)
CODE_ALIASES = {"KOS": "XKX", "SOL": "SOM", "CYN": "CYP", "SAH": "MAR", "KAB": "KAZ", "PSX": "PSE"}


def ne_code(rec):
    code = rec["ISO_A3_EH"]
    if code in ("-99", "", None):
        code = rec["ADM0_A3"]
    return CODE_ALIASES.get(code, code)


def load_countries():
    sf = shapefile.Reader(str(next((RAW / "ne").glob("ne_10m_admin_0_countries.shp"))), encoding="utf-8")
    countries = [{"code": "UNK", "name": "Unassigned", "region": "_default"}]
    geoms = []
    for sr in sf.iterShapeRecords():
        rec = sr.record.as_dict()
        geom = shape(sr.shape.__geo_interface__)
        if not geom.is_valid:
            geom = geom.buffer(0)
        code = ne_code(rec)
        countries.append({"code": code, "name": rec["NAME_LONG"] or rec["NAME"], "region": rec["REGION_WB"]})
        geoms.append(geom)
    return countries, geoms


def load_zones():
    path = next(iter(glob.glob(str(RAW / "tz" / "*.json"))))
    gj = json.loads(Path(path).read_text())
    zones, geoms = [], []
    for f in gj["features"]:
        zones.append(f["properties"]["tzid"])
        geoms.append(shape(f["geometry"]))
    return zones, geoms


def burn(geoms, bboxes, ids, strip_box, out_shape, transform, all_touched=False):
    shapes = [(g, i) for g, b, i in zip(geoms, bboxes, ids) if strip_box.intersects(b)]
    if not shapes:
        return np.zeros(out_shape, dtype=np.uint16)
    return rasterize(shapes, out_shape=out_shape, transform=transform, fill=0,
                     dtype="uint16", all_touched=all_touched)


def main():
    t0 = time.time()
    sc = load_scenario()
    cell = float(val(sc, "data.grid_deg"))
    snap_km = float(val(sc, "data.coast_snap_km"))  # distance uses 111.32 km per degree (conservative off the equator)
    n_rows, n_cols = int(round(180 / cell)), int(round(360 / cell))

    countries, c_geoms = load_countries()
    zones, z_geoms = load_zones()
    c_bbox = [box(*g.bounds) for g in c_geoms]
    z_bbox = [box(*g.bounds) for g in z_geoms]
    c_ids = list(range(1, len(c_geoms) + 1))
    z_ids = list(range(1, len(z_geoms) + 1))
    zones = ["(none)"] + zones
    print(f"{len(countries)-1} countries, {len(zones)-1} zones loaded in {time.time()-t0:.0f}s")

    tif = next(iter(glob.glob(str(RAW / "ghs" / "*.tif"))))
    parts = []
    with rasterio.open(tif) as src:
        print("GHS raster:", src.width, "x", src.height, src.bounds, src.crs, "nodata", src.nodata)
        res_x, res_y = src.transform.a, -src.transform.e
        px_km2 = (np.radians(res_x) * 6371.0088) * (np.radians(res_y) * 6371.0088)  # at the equator
        for r0 in range(0, src.height, STRIP_ROWS):
            h = min(STRIP_ROWS, src.height - r0)
            win = Window(0, r0, src.width, h)
            pop = src.read(1, window=win).astype(np.float64)
            pop[(pop < 0) | ~np.isfinite(pop)] = 0.0
            if src.nodata is not None:
                pop[pop == src.nodata] = 0.0
            if not pop.any():
                continue
            tr = src.window_transform(win)
            west, north = tr.c, tr.f
            sbox = box(west, north - h * res_y, west + src.width * res_x, north)
            zid = burn(z_geoms, z_bbox, z_ids, sbox, pop.shape, tr)
            cid = burn(c_geoms, c_bbox, c_ids, sbox, pop.shape, tr)
            # slivers between zone polygons: take the nearest zone
            if ((zid == 0) & (pop > 0)).any() and (zid > 0).any():
                _, (ir, ic) = distance_transform_edt(zid == 0, return_indices=True)
                gap = (zid == 0) & (pop > 0)
                zid[gap] = zid[ir[gap], ic[gap]]
            cid_t = burn(c_geoms, c_bbox, c_ids, sbox, pop.shape, tr, all_touched=True)
            cid = np.where(cid == 0, cid_t, cid)
            # waterfront pixels the generalized coastline puts in the sea: take the nearest country pixel
            orphan = (cid == 0) & (pop > 0)
            if orphan.any() and (cid > 0).any():
                dist, (ir, ic) = distance_transform_edt(cid == 0, return_indices=True)
                snap = orphan & (dist * res_x * 111.32 <= snap_km)
                cid[snap] = cid[ir[snap], ic[snap]]

            rr, cc = np.nonzero(pop > 0)
            lat = north - (rr + 0.5) * res_y
            lon = west + (cc + 0.5) * res_x
            crow = np.clip(((90.0 - lat) / cell).astype(np.int64), 0, n_rows - 1)
            ccol = np.clip(((lon + 180.0) / cell).astype(np.int64), 0, n_cols - 1)
            df = pd.DataFrame({
                "cell": crow * n_cols + ccol,
                "tz": zid[rr, cc], "ctry": cid[rr, cc], "pop": pop[rr, cc],
                # sqrt(people x pixel area): summed, it gives a rooftop tour length via the BHH formula (Stage 3)
                "spa": np.sqrt(pop[rr, cc] * px_km2 * np.cos(np.radians(lat))),
            })
            parts.append(df.groupby(["cell", "tz", "ctry"], sort=False, as_index=False)[["pop", "spa"]].sum())
            print(f"  rows {r0:>5}-{r0+h:<5} lat {north:6.1f}  pixels {len(rr):>9,}  pop {pop.sum()/1e6:9.1f} M"
                  f"  ({time.time()-t0:.0f}s)")

    rec = pd.concat(parts).groupby(["cell", "tz", "ctry"], as_index=False)[["pop", "spa"]].sum()
    total_pop = rec["pop"].sum()

    # ---- children: national under-18 share, regional population-weighted fallback
    age = json.loads((ROOT / "data/processed/age_by_country.json").read_text())
    regions = sorted({c["region"] for c in countries})
    reg_num, reg_den = {}, {}
    for c in countries:
        a = age.get(c["code"])
        if a:
            reg_num[c["region"]] = reg_num.get(c["region"], 0) + a["child_share"] * a["total"]
            reg_den[c["region"]] = reg_den.get(c["region"], 0) + a["total"]
    fallback = val(sc, "data.child_share_fallback")
    overrides = val(sc, "data.child_share_override_by_country")
    for c in countries:
        a = age.get(c["code"])
        if c["code"] in overrides:
            c["child_share"], c["child_share_source"] = overrides[c["code"]], "config override"
        elif a:
            c["child_share"], c["child_share_source"] = a["child_share"], f"World Bank {a['year']}"
        elif reg_den.get(c["region"]):
            c["child_share"], c["child_share_source"] = reg_num[c["region"]] / reg_den[c["region"]], "regional average"
        else:
            c["child_share"], c["child_share_source"] = fallback, "config fallback"

    cs = np.array([c["child_share"] for c in countries])
    rec["children"] = rec["pop"].to_numpy() * cs[rec["ctry"].to_numpy()]

    # ---- default homes (the browser recomputes these live from scenario.json sliders)
    hh = sc["households"]
    mult = hh["santa_visit_share_global_multiplier"]["value"]
    sh_reg, sh_cty = hh["santa_visit_share_by_region"]["value"], hh["santa_visit_share_by_country"]["value"]
    kph_reg = hh["kids_per_household_by_region"]["value"]
    for c in countries:
        share = sh_cty.get(c["code"], sh_reg.get(c["region"], sh_reg["_default"]))
        c["visit_share_default"] = min(1.0, share * mult)
        c["kids_per_household_default"] = kph_reg.get(c["region"], kph_reg["_default"])
    hf = np.array([c["visit_share_default"] / c["kids_per_household_default"] for c in countries])
    rec["homes"] = rec["children"].to_numpy() * hf[rec["ctry"].to_numpy()]

    # ---- time-zone windows
    dw = sc["delivery_window"]
    s_min, e_min = hhmm_to_minutes(dw["local_start"]["value"]), hhmm_to_minutes(dw["local_end"]["value"])
    zone_info = [{"tzid": "(none)", "start": 0, "end": 0, "off_start": 0, "off_end": 0}]
    for z in zones[1:]:
        s, e, o1, o2 = delivery_window_utc(z, dw["date_local"]["value"], s_min, e_min)
        zone_info.append({"tzid": z, "start": s, "end": e, "off_start": o1, "off_end": o2})
    zs = np.array([z["start"] for z in zone_info])
    ze = np.array([z["end"] for z in zone_info])
    rec["w_start"] = zs[rec["tz"].to_numpy()]
    rec["w_end"] = ze[rec["tz"].to_numpy()]

    # ---- per-zone and per-country totals
    zt = rec.groupby("tz")[["pop", "children", "homes"]].sum()
    for i, z in enumerate(zone_info):
        row = zt.loc[i] if i in zt.index else None
        z["pop"] = float(row["pop"]) if row is not None else 0.0
        z["homes"] = float(row["homes"]) if row is not None else 0.0
    ct = rec.groupby("ctry")[["pop", "children", "homes"]].sum()
    for i, c in enumerate(countries):
        row = ct.loc[i] if i in ct.index else None
        c["pop"] = float(row["pop"]) if row is not None else 0.0
        c["children"] = float(row["children"]) if row is not None else 0.0
        c["homes"] = float(row["homes"]) if row is not None else 0.0

    # ---- the real delivery window, from populated zones only
    MIN_HOMES = 1.0
    zz = [z for z in zone_info[1:] if z["homes"] >= MIN_HOMES]
    first = min(zz, key=lambda z: z["start"])
    last = max(zz, key=lambda z: z["end"])
    allz = zone_info[1:]
    first_any = min(allz, key=lambda z: z["start"])
    last_any = max(allz, key=lambda z: z["end"])
    base = datetime.fromisoformat(dw["date_local"]["value"])

    def iso(m):
        return (base + timedelta(minutes=m)).strftime("%Y-%m-%d %H:%M UTC")

    by_off = {}
    for z in zone_info[1:]:
        by_off.setdefault(z["off_start"], [0.0, 0.0, []])
        by_off[z["off_start"]][0] += z["homes"]
        by_off[z["off_start"]][1] += z["pop"]
        if z["homes"] >= MIN_HOMES:
            by_off[z["off_start"]][2].append(z["tzid"])

    unassigned_pop = float(rec.loc[rec["ctry"] == 0, "pop"].sum())
    summary = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "scenario": val(sc, "meta.scenario_name"),
        "grid_deg": cell,
        "records": int(len(rec)),
        "cells_with_people": int(rec["cell"].nunique()),
        "population": float(total_pop),
        "children_under_18": float(rec["children"].sum()),
        "homes_to_visit": float(rec["homes"].sum()),
        "children_visited": float((rec["children"].to_numpy()
                                   * np.array([c["visit_share_default"] for c in countries])[rec["ctry"].to_numpy()]).sum()),
        "unassigned_country_population": unassigned_pop,
        "window": {
            "local": f'{dw["local_start"]["value"]}–{dw["local_end"]["value"]}',
            "first_start_utc": iso(first["start"]), "first_zone": first["tzid"],
            "first_zone_offset_min": first["off_start"],
            "last_end_utc": iso(last["end"]), "last_zone": last["tzid"],
            "last_zone_offset_min": last["off_end"],
            "hours_populated": (last["end"] - first["start"]) / 60.0,
            "hours_all_zones_incl_uninhabited": (last_any["end"] - first_any["start"]) / 60.0,
            "first_any_zone": first_any["tzid"], "last_any_zone": last_any["tzid"],
            "start_min": first["start"], "end_min": last["end"],
        },
        "homes_by_utc_offset": [
            {"offset_min": k, "homes": v[0], "pop": v[1], "zones": sorted(v[2])}
            for k, v in sorted(by_off.items(), reverse=True)
        ],
        "top_countries_by_homes": [
            {k: c[k] for k in ("code", "name", "region", "pop", "children", "homes", "child_share",
                               "visit_share_default", "kids_per_household_default")}
            for c in sorted(countries, key=lambda c: -c["homes"])[:25]
        ],
        "by_region": [
            {"region": r,
             "pop": float(sum(c["pop"] for c in countries if c["region"] == r)),
             "children": float(sum(c["children"] for c in countries if c["region"] == r)),
             "homes": float(sum(c["homes"] for c in countries if c["region"] == r))}
            for r in regions
        ],
        "dst_changes_inside_window": [z["tzid"] for z in zone_info[1:] if z["off_start"] != z["off_end"]],
    }

    # ---- hand checks: independent quick calculations to compare against the gridded result
    wld = age["WLD"]
    hand_kids = wld["total"] * wld["child_share"]
    win_len_h = ((e_min - s_min) % 1440) / 60.0
    hand_window = (14 - (-11)) + win_len_h  # Kiritimati UTC+14 to Pago Pago UTC-11, plus the local window
    # national (non-gridded) homes: World Bank country totals x child share x visit share / kids per home
    hand_homes, seen = 0.0, set()
    for c in countries[1:]:
        a = age.get(c["code"])
        if c["code"] in seen:  # Natural Earth lists some territories under their parent's code (e.g. Clipperton -> FRA)
            continue
        seen.add(c["code"])
        if a:
            hand_homes += a["total"] * a["child_share"] * c["visit_share_default"] / c["kids_per_household_default"]

    def hc(name, hand, sim, hand_text, sim_text, how):
        return {"name": name, "hand": hand, "sim": sim, "hand_text": hand_text, "sim_text": sim_text,
                "how": how, "diff_pct": 100.0 * (sim - hand) / hand}

    summary["hand_checks"] = [
        hc("Children under 18", hand_kids, summary["children_under_18"],
           f"{hand_kids/1e9:.2f} B", f'{summary["children_under_18"]/1e9:.2f} B',
           f"World Bank world population {wld['total']/1e9:.2f} B x world under-18 share {wld['child_share']:.3f}"),
        hc("Delivery window", hand_window, summary["window"]["hours_populated"],
           f"{hand_window:.1f} h", f'{summary["window"]["hours_populated"]:.1f} h',
           "UTC+14 (Kiribati) to UTC-11 (American Samoa) = 25 h, plus the 7 h local window"),
        hc("Homes to visit", hand_homes, summary["homes_to_visit"],
           f"{hand_homes/1e6:.0f} M", f'{summary["homes_to_visit"]/1e6:.0f} M',
           "Same household rules applied to national totals, no grid (tests the gridding, not the rules)"),
    ]

    # ---- binary records for the browser
    rec = rec.sort_values(["w_start", "cell"]).reset_index(drop=True)
    cols = {
        "cell_row": (rec["cell"] // n_cols).astype("<u2"),
        "cell_col": (rec["cell"] % n_cols).astype("<u2"),
        "tz": rec["tz"].astype("<u2"),
        "ctry": rec["ctry"].astype("<u2"),
        "pop": rec["pop"].astype("<f4"),
        "children": rec["children"].astype("<f4"),
        "sqrt_pa": rec["spa"].astype("<f4"),  # km x sqrt(people)
    }
    layout, offset, blob = [], 0, bytearray()
    for name, arr in cols.items():
        b = arr.to_numpy().tobytes()
        pad = (-offset) % 4
        blob += b"\0" * pad
        offset += pad
        layout.append({"name": name, "dtype": arr.dtype.str, "offset": offset, "count": len(arr)})
        blob += b
        offset += len(b)
    WEB.mkdir(parents=True, exist_ok=True)
    (WEB / "records.bin").write_bytes(bytes(blob))
    meta = {
        "grid_deg": cell, "n_rows": n_rows, "n_cols": n_cols, "count": int(len(rec)),
        "time_base_utc": f'{dw["date_local"]["value"]}T00:00:00Z',
        "layout": layout,
        "zones": zone_info,
        "countries": countries,
    }
    (WEB / "records_meta.json").write_text(json.dumps(meta, separators=(",", ":")))
    (WEB / "summary.json").write_text(json.dumps(summary, indent=1))

    # ---- simplified borders for the globe
    lines = []
    for g in c_geoms:
        s = g.simplify(0.05, preserve_topology=True)
        polys = [s] if s.geom_type == "Polygon" else list(getattr(s, "geoms", []))
        for p in polys:
            if p.geom_type != "Polygon":
                continue
            coords = np.round(np.asarray(p.exterior.coords), 2)
            if len(coords) >= 4:
                lines.append(coords.ravel().tolist())
    (WEB / "borders.json").write_text(json.dumps(lines, separators=(",", ":")))

    print(json.dumps({k: summary[k] for k in ("population", "children_under_18", "homes_to_visit", "records",
                                                "unassigned_country_population")}, indent=1))
    print(json.dumps(summary["window"], indent=1))
    print(f"done in {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main()
