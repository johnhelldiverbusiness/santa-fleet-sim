"""Stage 4: fuel, refuelling, tanker tracks, forward bases, and the updated fleet.

Steps
 1. Re-cut each UTC-offset route into sectors, now flying the fuel model: a jet leaves the route at bingo fuel, glides
    down to a KC-25 at Mach 0.8 / 7,600 m, takes fuel on the boom, climbs back to Mach 6 and rejoins where it left.
    A sector ends when the next leg no longer fits in the delivery window.
 2. Group refuel requests into tanker tracks (racetrack holding patterns) within tankers.kc25.track_radius_km.
 3. Choose bases.forward_count land bases (plus North Pole HQ) that minimise transit time: jets to sector starts/ends
    (at Mach 6) and tankers to their tracks (at Mach 0.8). Greedy k-median, then swap passes.
 4. Re-cut sectors with each sector's real take-off fuel (distance from its base), rebuild tracks.
 5. Schedule tankers per track (one boom, 110 t each, endurance limit) and count aircraft per base with turnarounds.
 6. Assign jets to sectors: a jet can fly a later sector from the base where it landed, after its ground turnaround.
Outputs web/data/fleet.json and web/data/fleet.bin (new visit times per route node).
"""
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
from rasterio.features import rasterize
from rasterio.transform import from_origin
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.atmos import tas_from_mach  # noqa: E402
from pipeline.build_homes import load_countries  # noqa: E402
from pipeline.config import load_scenario, val  # noqa: E402
from pipeline.fuel import JetModel, sr71_reference_burn_kg_h  # noqa: E402

WEB = ROOT / "web/data"
R_KM = 6371.0088


def unit_vec(lat, lon):
    la, lo = np.radians(lat), np.radians(lon)
    return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], axis=-1)


def to_latlon(v):
    v = v / np.linalg.norm(v)
    return float(np.degrees(np.arcsin(np.clip(v[2], -1, 1)))), float(np.degrees(np.arctan2(v[1], v[0])))


def arc_km(p, q):
    return 2 * R_KM * np.arcsin(np.clip(np.linalg.norm(np.asarray(p) - np.asarray(q), axis=-1) / 2, 0, 1))


def load_routes():
    info = json.loads((WEB / "routes.json").read_text())
    buf = (WEB / "routes.bin").read_bytes()
    cols = {f["name"]: np.frombuffer(buf, dtype=f["dtype"], count=f["count"], offset=f["offset"]) for f in info["layout"]}
    return info, cols


# ------------------------------------------------------------------ sectors with fuel
def path_point(P, cum, x):
    """Unit vector at distance x (km) along a path of unit vectors P with cumulative distances cum."""
    k = int(np.clip(np.searchsorted(cum, x, side="right") - 1, 0, max(0, len(cum) - 2)))
    if len(cum) < 2:
        return P[0]
    f = 0.0 if cum[k + 1] <= cum[k] else (x - cum[k]) / (cum[k + 1] - cum[k])
    f = min(1.0, max(0.0, f))
    p, q = P[k], P[k + 1]
    om = math.acos(max(-1.0, min(1.0, float(p @ q))))
    if om < 1e-12:
        return p
    return (math.sin((1 - f) * om) * p + math.sin(f * om) * q) / math.sin(om)


def sectorize(m, cyc, P, cum, nodes, start, end, entry_fuel):
    """Walk one group's path; the jet's position is its distance x (km) along the path. Times in minutes.
    A delivery stretch is a 'path' segment (x0..x1 over t0..t1 at cruise TAS); a refuel excursion happens at x."""
    v_kmmin = m.v * 60 / 1000
    burn_km = m.burn_per_m * 1000
    cyc_min = cyc["total_s"] / 60
    cyc_burn = cyc["descent_kg"] + cyc["join_kg"] + cyc["contact_kg"] + cyc["climb_kg"]
    n = len(nodes)
    visits = np.full(n, np.nan)
    sectors = []
    i = 0
    while i < n:
        t, x = float(start), float(cum[i])
        fuel = entry_fuel(i)
        pre = False
        if fuel < m.bingo + burn_km * 50:  # top off before the window rather than start nearly empty
            pre = True
            fuel = cyc["fuel_after_kg"]
        burned, refuels, segs = 0.0, [], []
        visits[i] = t
        px0, pt0 = x, t
        j = i
        while j + 1 < n:
            target = float(cum[j + 1])
            ok = True
            while True:
                need = target - x
                can = (fuel - m.bingo) / burn_km
                if can >= need - 1e-9:
                    ok = t + need / v_kmmin <= end + 1e-9
                    break
                fly = max(0.0, can)
                if t + fly / v_kmmin + cyc_min > end:
                    ok = False
                    break
                t += fly / v_kmmin
                x += fly
                fuel -= fly * burn_km
                burned += fly * burn_km
                if t > pt0:
                    segs.append({"k": "path", "t0": pt0, "t1": t, "x0": px0, "x1": x})
                vec = path_point(P, cum, x)
                refuels.append({"t": t, "x": x, "vec": vec, "fuel_before": fuel})
                segs.append({"k": "refuel", "t0": t, "t1": t + cyc_min, "x": x})
                t += cyc_min
                burned += cyc_burn
                fuel = cyc["fuel_after_kg"]
                px0, pt0 = x, t
            if not ok:
                break
            need = target - x
            t += need / v_kmmin
            fuel -= need * burn_km
            burned += need * burn_km
            x = target
            j += 1
            visits[j] = t
        if t > pt0:
            segs.append({"k": "path", "t0": pt0, "t1": t, "x0": px0, "x1": x})
        sectors.append({"i0": i, "i1": j, "n0": int(nodes[i]), "n1": int(nodes[j]), "t_start": float(start), "t_end": float(t),
                        "x_start": float(cum[i]), "x_end": float(x),
                        "pre_topoff": pre, "fuel_entry": float(entry_fuel(i)), "fuel_end": float(fuel),
                        "burned_route": float(burned), "refuels": refuels, "segs": segs,
                        "length_km": float(x - cum[i])})
        i = j + 1
    return sectors, visits


def build_all_sectors(m, cyc, info, cols, entry_fuel_for_node):
    V = unit_vec(cols["lat"].astype(float), cols["lon"].astype(float))
    group = cols["group"]
    all_sectors, visits = [], np.full(len(group), np.nan)
    for gi, g in enumerate(info["groups"]):
        nodes = np.flatnonzero(group == gi)
        P = V[nodes]
        seg = arc_km(P[:-1], P[1:]) if len(nodes) > 1 else np.zeros(0)
        cum = np.concatenate([[0.0], np.cumsum(seg)])
        secs, vis = sectorize(m, cyc, P, cum, nodes, g["start"], g["end"], lambda i: entry_fuel_for_node(int(nodes[i])))
        for s in secs:
            s["group"] = gi
            s["off"] = g["off"]
            s["window_end"] = g["end"]
        all_sectors += secs
        visits[nodes] = vis
    return all_sectors, visits, V


# ------------------------------------------------------------------ tanker tracks
def refuel_requests(sectors, V, m, cyc, post):
    req = []
    for si, s in enumerate(sectors):
        for r in s["refuels"]:
            req.append({"sector": si, "vec": r["vec"], "t_contact": r["t"] + (cyc["descent_s"] + cyc["join_s"]) / 60,
                        "dur": cyc["contact_s"] / 60, "kg": cyc["transfer_kg"], "kind": "route"})
        if s["pre_topoff"]:
            t_contact = s["t_start"] - (cyc["climb_s"] + cyc["contact_s"]) / 60
            req.append({"sector": si, "vec": V[s["n0"]], "t_contact": t_contact, "dur": cyc["contact_s"] / 60,
                        "kg": cyc["transfer_kg"], "kind": "pre"})
    return req + list(post)


def make_tracks(req, radius_km):
    if not req:
        return [], np.zeros(0, int)
    X = np.array([r["vec"] for r in req])
    tree = cKDTree(X)
    chord = 2 * math.sin(radius_km / R_KM / 2)
    nb = tree.query_ball_point(X, chord)
    unassigned = np.ones(len(req), bool)
    track_of = -np.ones(len(req), int)
    centers = []
    dens = np.array([len(x) for x in nb])
    for seed in np.argsort(-dens):
        if not unassigned[seed]:
            continue
        members = [k for k in nb[seed] if unassigned[k]]
        tid = len(centers)
        for k in members:
            unassigned[k] = False
            track_of[k] = tid
        c = X[members].mean(0)
        centers.append(c / np.linalg.norm(c))
    return np.array(centers), track_of


# ------------------------------------------------------------------ bases
def land_candidates(deg):
    countries, geoms = load_countries()
    n_r, n_c = int(180 / deg), int(360 / deg)
    ids = rasterize([(g, i + 1) for i, g in enumerate(geoms)], out_shape=(n_r, n_c),
                    transform=from_origin(-180, 90, deg, deg), fill=0, dtype="uint16", all_touched=True)
    rr, cc = np.nonzero(ids)
    lat = 90 - (rr + 0.5) * deg
    lon = -180 + (cc + 0.5) * deg
    names = [countries[int(i)]["name"] for i in ids[rr, cc]]
    return lat, lon, names


def choose_bases(demand_vec, demand_w, cand_vec, hq_vec, k, swap_passes):
    D = arc_km(demand_vec[:, None, :], cand_vec[None, :, :]).astype(np.float32)  # demand x candidates
    d_hq = arc_km(demand_vec, hq_vec[None, :]).astype(np.float32)
    w = demand_w.astype(np.float32)
    chosen = []
    cur = d_hq.copy()
    for _ in range(k):
        cost = (np.minimum(cur[:, None], D) * w[:, None]).sum(0)
        cost[chosen] = np.inf
        c = int(np.argmin(cost))
        chosen.append(c)
        cur = np.minimum(cur, D[:, c])
    best = float((cur * w).sum())
    for _ in range(swap_passes):
        improved = False
        for pos in range(k):
            others = [c for i, c in enumerate(chosen) if i != pos]
            base_min = np.minimum(d_hq, D[:, others].min(1)) if others else d_hq
            cost = (np.minimum(base_min[:, None], D) * w[:, None]).sum(0)
            cost[others] = np.inf
            c = int(np.argmin(cost))
            if cost[c] < best - 1e-6:
                chosen[pos], best, improved = c, float(cost[c]), True
        if not improved:
            break
    return chosen, best


# ------------------------------------------------------------------ scheduling
def interval_fleet(intervals):
    """Minimum aircraft to cover intervals [(start, end)] at one base."""
    ev = sorted([(s, 1) for s, e in intervals] + [(e, -1) for s, e in intervals], key=lambda x: (x[0], x[1]))
    cur = peak = 0
    for _, d in ev:
        cur += d
        peak = max(peak, cur)
    return peak


def schedule_tankers(req, track_of, centers, base_vec, sc):
    t = sc["tankers"]["kc25"]
    v = lambda k: t[k]["value"]  # noqa: E731
    v_t = tas_from_mach(v("cruise_mach"), v("cruise_alt_m")) * 60 / 1000  # km/min
    gap = sc["refuel"]["boom_gap_min"]["value"]
    sorties, infeasible = [], []
    track_info = []
    for tid, c in enumerate(centers):
        dist = arc_km(base_vec, c[None, :])
        b = int(np.argmin(dist))
        transit = float(dist[b]) / v_t
        station_max = v("endurance_h") * 60 - 2 * transit
        contacts = sorted([r for r, tr in zip(req, track_of) if tr == tid], key=lambda r: r["t_contact"])
        if station_max <= contacts[0]["dur"] if contacts else False:
            infeasible.append(tid)
        tk = []
        for r in contacts:
            best = None
            for k in tk:
                if (k["boom_free"] + gap <= r["t_contact"] + 1e-9 and k["fuel"] >= r["kg"] - 1e-6
                        and r["t_contact"] + r["dur"] <= k["station_end_max"] + 1e-9
                        and r["t_contact"] - k["last_end"] <= v("idle_gap_max_h") * 60):
                    if best is None or k["fuel"] < best["fuel"]:
                        best = k
            if best is None:
                arrive = r["t_contact"] - v("station_lead_min")
                best = {"track": tid, "base": b, "arrive": arrive, "station_end_max": arrive + station_max,
                        "fuel": v("transferable_fuel_kg"), "boom_free": -1e18, "last_end": arrive, "contacts": 0,
                        "transferred": 0.0}
                tk.append(best)
            best["fuel"] -= r["kg"]
            best["boom_free"] = r["t_contact"] + r["dur"]
            best["last_end"] = r["t_contact"] + r["dur"]
            best["contacts"] += 1
            best["transferred"] += r["kg"]
            r["tanker"] = len(sorties) + tk.index(best)
        for k in tk:
            k["depart"] = k["arrive"] - transit
            k["leave"] = k["last_end"]
            k["home"] = k["leave"] + transit
            k["transit_min"] = transit
            k["hours"] = (k["home"] - k["depart"]) / 60
            k["own_burn_kg"] = k["hours"] * v("own_burn_kg_h")
        lat, lon = to_latlon(c)
        track_info.append({"id": tid, "lat": lat, "lon": lon, "base": b, "transit_min": transit,
                           "contacts": len(contacts), "transfer_kg": float(sum(r["kg"] for r in contacts)),
                           "sorties": len(tk), "first": contacts[0]["t_contact"] if contacts else None,
                           "last": contacts[-1]["t_contact"] + contacts[-1]["dur"] if contacts else None})
        sorties += tk
    airborne = interval_fleet([(s["depart"], s["home"]) for s in sorties])
    return sorties, track_info, airborne, infeasible


def assign_aircraft(tasks, base_vec, ferry_min, turnaround):
    """Greedy fleet assignment. tasks: list of dicts with dep_base, t_dep, arr_base, t_arr.
    An aircraft that landed at base A can fly a task from base B if avail + ferry(A->B) <= t_dep.
    Prefers no repositioning, then the shortest ferry. Returns aircraft list; sets task['ac'], task['ferry_from']."""
    D = arc_km(base_vec[:, None, :], base_vec[None, :, :])
    order = sorted(range(len(tasks)), key=lambda i: tasks[i]["t_dep"])
    fleet, ferries = [], []
    for ti in order:
        t = tasks[ti]
        best, best_key = None, None
        for ac in fleet:
            fm = ferry_min(D[ac["base"], t["dep_base"]]) if ac["base"] != t["dep_base"] else 0.0
            if ac["avail"] + fm <= t["t_dep"] + 1e-9:
                key = (fm, -ac["avail"])
                if best is None or key < best_key:
                    best, best_key = ac, key
        if best is None:
            best = {"id": len(fleet) + 1, "base": t["dep_base"], "avail": -1e18, "tasks": [], "home": t["dep_base"]}
            fleet.append(best)
        elif best["base"] != t["dep_base"]:
            fm = ferry_min(D[best["base"], t["dep_base"]])
            ferries.append({"ac": best["id"], "from": best["base"], "to": t["dep_base"], "km": float(D[best["base"], t["dep_base"]]),
                            "t_dep": t["t_dep"] - fm, "t_arr": t["t_dep"], "minutes": fm})
        best["tasks"].append(ti)
        t["ac"] = best["id"]
        best["base"] = t["arr_base"]
        best["avail"] = t["t_arr"] + turnaround
    return fleet, ferries


# ------------------------------------------------------------------ main
def main():
    t0 = time.time()
    sc = load_scenario()
    m = JetModel(sc)
    cyc = m.cycle()
    perf = m.summary()
    info, cols = load_routes()
    v_kmmin = m.v * 60 / 1000
    burn_km = m.burn_per_m * 1000
    k_t = sc["tankers"]["kc25"]
    v_tanker = tas_from_mach(k_t["cruise_mach"]["value"], k_t["cruise_alt_m"]["value"]) * 60 / 1000

    def takeoff_entry(d_km):
        cruise = max(0.0, d_km - m.to_d / 1000)
        return m.usable - m.to_fuel - cruise * burn_km

    # pass 1: take-off right under the route
    sectors, visits, V = build_all_sectors(m, cyc, info, cols, lambda n: takeoff_entry(0.0))
    req1 = refuel_requests(sectors, V, m, cyc, [])
    centers1, track_of1 = make_tracks(req1, k_t["track_radius_km"]["value"])
    print(f"pass 1: {len(sectors)} sectors, {len(req1)} refuels, {len(centers1)} tracks ({time.time()-t0:.0f}s)")

    # bases
    bc = sc["bases"]
    cand_lat, cand_lon, cand_names = land_candidates(bc["candidate_deg"]["value"])
    cand_vec = unit_vec(cand_lat, cand_lon)
    hq_vec = unit_vec(np.array([bc["hq_lat"]["value"]]), np.array([bc["hq_lon"]["value"]]))[0]
    dem, w = [], []
    for s in sectors:  # jets: hours per km at Mach 6, both ends
        dem += [V[s["n0"]], V[s["n1"]]]
        w += [1 / v_kmmin, 1 / v_kmmin]
    tr_kg = np.bincount(track_of1, weights=[r["kg"] for r in req1], minlength=len(centers1))
    for c, kg in zip(centers1, tr_kg):  # tankers: estimated sorties x 2 legs, at Mach 0.8
        dem.append(c)
        w.append(2 * max(1.0, kg / k_t["transferable_fuel_kg"]["value"]) / v_tanker)
    chosen, cost = choose_bases(np.array(dem), np.array(w), cand_vec, hq_vec, bc["forward_count"]["value"],
                                bc["swap_passes"]["value"])
    bases = [{"id": 0, "name": "North Pole HQ", "lat": bc["hq_lat"]["value"], "lon": bc["hq_lon"]["value"], "hq": True}]
    for i, c in enumerate(chosen):
        bases.append({"id": i + 1, "name": f"FB-{i+1:02d} {cand_names[c]}", "lat": float(cand_lat[c]),
                      "lon": float(cand_lon[c]), "hq": False})
    base_vec = unit_vec(np.array([b["lat"] for b in bases]), np.array([b["lon"] for b in bases]))
    print(f"bases chosen, objective {cost:,.0f} transit-hours ({time.time()-t0:.0f}s)")

    def nearest_base(vec):
        d = arc_km(base_vec, vec[None, :])
        b = int(np.argmin(d))
        return b, float(d[b])

    # pass 2: real take-off fuel from the base nearest each sector start
    sectors, visits, V = build_all_sectors(m, cyc, info, cols, lambda n: takeoff_entry(nearest_base(V[n])[1]))

    # departure, return and landing for every sector
    post = []
    land_cruise_free = m.land_d / 1000
    for si, s in enumerate(sectors):
        b0, d0 = nearest_base(V[s["n0"]])
        transit_out = max(0.0, d0 - m.to_d / 1000) / v_kmmin
        pre_t = cyc["total_s"] / 60 if s["pre_topoff"] else 0.0
        s["base_dep"] = b0
        s["t_depart"] = s["t_start"] - m.to_t / 60 - transit_out - pre_t
        b1, d1 = nearest_base(V[s["n1"]])
        need = max(0.0, d1 - land_cruise_free) * burn_km + m.land_fuel + m.reserve
        fuel = s["fuel_end"]
        t = s["t_end"]
        s["post_refuel"] = False
        if fuel < need:
            s["post_refuel"] = True
            post.append({"sector": si, "vec": V[s["n1"]], "t_contact": t + (cyc["descent_s"] + cyc["join_s"]) / 60,
                         "dur": cyc["contact_s"] / 60, "kg": m.usable - (fuel - cyc["descent_kg"] - cyc["join_kg"]) + cyc["contact_kg"],
                         "kind": "post"})
            t += cyc["total_s"] / 60
            s["burned_route"] += cyc["descent_kg"] + cyc["join_kg"] + cyc["contact_kg"] + cyc["climb_kg"]
            fuel = cyc["fuel_after_kg"]
        cruise_back = max(0.0, d1 - land_cruise_free)
        fuel_land = fuel - cruise_back * burn_km - m.land_fuel
        s["base_arr"] = b1
        s["t_land"] = t + cruise_back / v_kmmin + m.land_t / 60
        s["fuel_land"] = float(fuel_land)
        s["dist_dep_km"], s["dist_arr_km"] = d0, d1
        # independent burn tally for the conservation check
        out_burn = m.to_fuel + max(0.0, d0 - m.to_d / 1000) * burn_km
        s["burned_total"] = (out_burn + s["burned_route"] + cruise_back * burn_km + m.land_fuel
                             + (cyc["descent_kg"] + cyc["join_kg"] + cyc["contact_kg"] + cyc["climb_kg"] if s["pre_topoff"] else 0))
        s["fuel_loaded"] = m.usable
        s["transfer"] = len(s["refuels"]) * cyc["transfer_kg"] + (cyc["transfer_kg"] if s["pre_topoff"] else 0) + \
            (post[-1]["kg"] if s["post_refuel"] else 0)

    req = refuel_requests(sectors, V, m, cyc, post)
    centers, track_of = make_tracks(req, k_t["track_radius_km"]["value"])
    sorties, tracks, tanker_airborne, infeasible = schedule_tankers(req, track_of, centers, base_vec, sc)
    turn = val(sc, "fleet.sr72s.ground_turnaround_min")
    t_turn = k_t["ground_turnaround_min"]["value"]

    def jet_ferry_min(d):  # take-off climb, cruise, idle glide to landing; short hops stay subsonic-ish (same total)
        return (m.to_t + m.land_t) / 60 + max(0.0, d - (m.to_d + m.land_d) / 1000) / v_kmmin

    def tanker_ferry_min(d):
        return d / v_tanker + 30  # plus 30 min climb/descent allowance

    jet_tasks = [{"dep_base": s["base_dep"], "t_dep": s["t_depart"], "arr_base": s["base_arr"], "t_arr": s["t_land"]} for s in sectors]
    jets, jet_ferries = assign_aircraft(jet_tasks, base_vec, jet_ferry_min, turn)
    for s, tk in zip(sectors, jet_tasks):
        s["jet"] = tk["ac"]
    jets_no_ferry, _ = assign_aircraft([dict(t) for t in jet_tasks], base_vec, lambda d: 1e18, turn)
    tk_tasks = [{"dep_base": s["base"], "t_dep": s["depart"], "arr_base": s["base"], "t_arr": s["home"]} for s in sorties]
    tankers, tanker_ferries = assign_aircraft(tk_tasks, base_vec, tanker_ferry_min, t_turn)
    for s, tk in zip(sorties, tk_tasks):
        s["ac"] = tk["ac"]
    tankers_no_ferry, _ = assign_aircraft([dict(t) for t in tk_tasks], base_vec, lambda d: 1e18, t_turn)
    tanker_fleet = len(tankers)
    print(f"pass 2: {len(sectors)} sectors, {len(req)} refuels, {len(centers)} tracks, {len(sorties)} tanker sorties, "
          f"{tanker_fleet} tankers, {len(jets)} jets ({time.time()-t0:.0f}s)")

    # ---------------- checks
    group = cols["group"]
    late = 0
    for gi, g in enumerate(info["groups"]):
        mm = group == gi
        late += int(((visits[mm] < g["start"] - 1e-6) | (visits[mm] > g["end"] + 1e-6) | np.isnan(visits[mm])).sum())
    min_contact = min([r["fuel_before"] - cyc["descent_kg"] - cyc["join_kg"] for s in sectors for r in s["refuels"]] or [m.reserve])
    min_land = min(s["fuel_land"] for s in sectors)
    loaded = sum(s["fuel_loaded"] for s in sectors)
    transferred = sum(r["kg"] for r in req)
    burned = sum(s["burned_total"] for s in sectors)
    remaining = sum(s["fuel_land"] for s in sectors)
    conservation = abs((loaded + transferred) - (burned + remaining)) / (loaded + transferred)
    max_track_dist = 0.0
    for r, tr in zip(req, track_of):
        max_track_dist = max(max_track_dist, float(arc_km(r["vec"], centers[tr])))
    tanker_fuel_min = min(s["fuel"] for s in sorties)
    tanker_over_endurance = sum(1 for s in sorties if s["hours"] > k_t["endurance_h"]["value"] + 1e-6)
    boom_ok = cyc["transfer_kg"] / (cyc["contact_s"] / 60) <= sc["refuel"]["boom_rate_kg_min"]["value"] + 1e-6
    checks = {
        "visits_outside_window": late,
        "min_fuel_at_contact_kg": float(min_contact), "min_fuel_at_landing_kg": float(min_land),
        "reserve_kg": m.reserve,
        "fuel_conservation_rel_error": conservation,
        "max_request_to_track_km": max_track_dist, "descent_glide_km": cyc["descent_km"],
        "tanker_min_fuel_left_kg": float(tanker_fuel_min), "tanker_sorties_over_endurance": tanker_over_endurance,
        "tracks_out_of_tanker_reach": infeasible, "boom_rate_ok": bool(boom_ok),
    }

    # ---------------- totals
    jet_hours = sum((s["t_land"] - s["t_depart"]) / 60 for s in sectors)
    deliver_hours = sum(s["length_km"] for s in sectors) / v_kmmin / 60
    refuel_hours = len(req) * cyc["total_s"] / 3600
    tanker_hours = sum(s["hours"] for s in sorties)
    tanker_own = sum(s["own_burn_kg"] for s in sorties)
    n_route_refuels = sum(len(s["refuels"]) for s in sectors)
    refuels_per_sector = [len(s["refuels"]) + s["pre_topoff"] + s["post_refuel"] for s in sectors]
    totals = {
        "sectors": len(sectors), "jets": len(jets), "tankers": tanker_fleet, "tanker_sorties": len(sorties),
        "tanker_peak_airborne": tanker_airborne, "tracks": len(centers), "bases": len(bases),
        "refuels": len(req), "refuels_on_route": n_route_refuels,
        "refuels_pre": sum(1 for r in req if r["kind"] == "pre"), "refuels_post": sum(1 for r in req if r["kind"] == "post"),
        "refuels_per_sector_mean": float(np.mean(refuels_per_sector)), "refuels_per_sector_max": int(max(refuels_per_sector)),
        "special_fuel_loaded_kg": loaded, "special_fuel_transferred_kg": transferred,
        "special_fuel_burned_kg": burned, "special_fuel_remaining_kg": remaining,
        "jet_fuel_tankers_kg": tanker_own,
        "jet_hours": jet_hours, "deliver_hours": deliver_hours, "refuel_hours": refuel_hours,
        "tanker_hours": tanker_hours,
        "jet_ferries": len(jet_ferries), "jet_ferry_km": float(sum(f["km"] for f in jet_ferries)),
        "jet_ferry_fuel_kg": float(sum(m.to_fuel + m.land_fuel + max(0.0, f["km"] - (m.to_d + m.land_d) / 1000) * burn_km for f in jet_ferries)),
        "tanker_ferries": len(tanker_ferries), "tanker_ferry_km": float(sum(f["km"] for f in tanker_ferries)),
        "tanker_ferry_fuel_kg": float(sum(f["minutes"] / 60 * k_t["own_burn_kg_h"]["value"] for f in tanker_ferries)),
        "jets_without_repositioning": len(jets_no_ferry), "tankers_without_repositioning": len(tankers_no_ferry),
    }

    # ---------------- fleet breakdown across stages (same window, more realism)
    cap = val(sc, "routes.window_use_fraction")
    stage3 = info["fleet_dedicated"]
    breakdown = [
        {"step": "Stage 3: route length and speed only", "jets": stage3},
        {"step": "+ refuelling (sectors re-cut with fuel)", "jets": len(sectors)},
        {"step": "+ bases, transit, 3 h ground turnaround, no repositioning", "jets": len(jets_no_ferry)},
        {"step": "+ jets reposition between bases to follow the night", "jets": len(jets)},
    ]
    del cap

    # ---------------- hand checks
    sr71 = sr71_reference_burn_kg_h(sc)
    r71 = sc["fleet"]["sr71_reference"]
    lo, hi = r71["published_burn_low_kg_h"]["value"], r71["published_burn_high_kg_h"]["value"]
    first_tank_min = (m.usable - m.to_fuel - m.bingo) / m.burn / 60  # cruise on the take-off tank, before refuel 1
    hand_refuels = (deliver_hours * 60 - len(sectors) * first_tank_min) / (cyc["cruise_between_s"] / 60)
    per_sortie = int(k_t["transferable_fuel_kg"]["value"] // cyc["transfer_kg"])
    hand_sorties = len(req) / max(1, per_sortie)
    hand_checks = [
        {"name": "SR-71 burn (fuel model on SR-71 numbers)", "hand_text": f"{lo/1000:.1f}–{hi/1000:.1f} t/h published",
         "sim_text": f"{sr71/1000:.1f} t/h", "hand": (lo + hi) / 2, "sim": sr71, "diff_pct": 100 * (sr71 - (lo + hi) / 2) / ((lo + hi) / 2),
         "how": "Same drag-power formula with SR-71 mass, L/D 6, efficiency 0.36 at Mach 3.2; published 36,000–44,000 lb/h"},
        {"name": "Refuels on the routes", "hand_text": f"{hand_refuels:.0f}", "sim_text": f"{n_route_refuels}",
         "hand": hand_refuels, "sim": n_route_refuels, "diff_pct": 100 * (n_route_refuels - hand_refuels) / hand_refuels,
         "how": f"(Delivery cruise {deliver_hours:.0f} h - {len(sectors)} sectors x {first_tank_min:.0f} min on the take-off tank) / {cyc['cruise_between_s']/60:.1f} min of cruise per refill"},
        {"name": "Tanker sorties", "hand_text": f"{hand_sorties:.0f}", "sim_text": f"{len(sorties)}",
         "hand": hand_sorties, "sim": len(sorties), "diff_pct": 100 * (len(sorties) - hand_sorties) / hand_sorties,
         "how": f"{len(req)} refuels / {per_sortie} per sortie (110 t // {cyc['transfer_kg']/1000:.1f} t = {per_sortie}: three fills need {3*cyc['transfer_kg']/1000:.1f} t). Extra sorties come from the first tanker on each of {len(centers)} tracks and the one boom"},
    ]

    # ---------------- outputs
    out_sectors = []
    for si, s in enumerate(sectors):
        out_sectors.append({
            "id": si, "jet": s["jet"], "group": s["group"], "off": s["off"], "n0": s["n0"], "n1": s["n1"],
            "base_dep": s["base_dep"], "base_arr": s["base_arr"], "t_depart": s["t_depart"], "t_start": s["t_start"],
            "t_end": s["t_end"], "t_land": s["t_land"], "length_km": s["length_km"], "refuels": len(s["refuels"]),
            "pre": s["pre_topoff"], "post": s["post_refuel"], "fuel_land": s["fuel_land"], "transfer": s["transfer"],
            "x_start": s["x_start"], "x_end": s["x_end"], "segs": s["segs"],
        })
    for r, tr in zip(req, track_of):
        r["track"] = int(tr)
    out_req = [{"sector": r["sector"], "track": r["track"], "t": r["t_contact"], "dur": r["dur"], "kg": r["kg"],
                "kind": r["kind"], "tanker": r.get("tanker")} for r in req]
    # tracks: place each refuel excursion's hold at its track
    base_stats = []
    for b in bases:
        deps = [s for s in sectors if s["base_dep"] == b["id"]]
        arrs = [s for s in sectors if s["base_arr"] == b["id"]]
        ground = [(s["t_land"], s["t_land"] + turn) for s in arrs]
        base_stats.append({**b,
                           "departures": len(deps), "arrivals": len(arrs),
                           "jets_based": sum(1 for j in jets if j["home"] == b["id"]),
                           "tankers_based": sum(1 for j in tankers if j["home"] == b["id"]),
                           "peak_jets_on_ground": interval_fleet(ground) if ground else 0,
                           "tanker_sorties": sum(1 for s in sorties if s["base"] == b["id"]),
                           "special_fuel_kg": float(len(deps) * m.usable + sum(s["transfer_kg"] for s in tracks if s["base"] == b["id"])),
                           "jet_fuel_kg": float(sum(s["own_burn_kg"] for s in sorties if s["base"] == b["id"]))})
    out = {
        "perf": perf, "cycle": cyc, "sr71_burn_kg_h": sr71, "tanker_tas_kmh": v_tanker * 60,
        "bases": base_stats, "tracks": tracks, "sectors": out_sectors, "requests": out_req,
        "sorties": [{k: s[k] for k in ("ac", "track", "base", "depart", "arrive", "leave", "home", "contacts", "transferred", "hours")} for s in sorties],
        "jets": [{"id": j["id"], "home": j["home"], "sectors": j["tasks"]} for j in jets],
        "tankers": [{"id": j["id"], "home": j["home"], "sorties": j["tasks"]} for j in tankers],
        "jet_ferries": jet_ferries, "tanker_ferries": tanker_ferries,
        "totals": totals, "breakdown": breakdown, "checks": checks, "hand_checks": hand_checks,
        "base_objective_hours": cost, "time_base_utc": info["time_base_utc"],
    }
    (WEB / "fleet.json").write_text(json.dumps(out, separators=(",", ":")))
    (WEB / "fleet.bin").write_bytes(visits.astype("<f4").tobytes())
    print(json.dumps(totals, indent=1))
    print(json.dumps(checks, indent=1))
    for h in hand_checks:
        print(f"{h['name']}: hand {h['hand_text']} sim {h['sim_text']} ({h['diff_pct']:+.1f}%)")
    print(f"done in {time.time()-t0:.0f}s")


if __name__ == "__main__":
    main()
