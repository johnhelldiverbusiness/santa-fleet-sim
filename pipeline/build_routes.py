"""Stage 3: delivery clusters, jet routes (nearest neighbour + 2-opt), sectors, and fleet size from route length and speed.

Model
  * A delivery cluster is one routes.cluster_deg grid square within one UTC offset. The jet passes one release point
    (the homes-weighted centre); guided presents cover the rest of the square (magic M2; Stage 5 checks glide reach).
  * All clusters with the same UTC offset share one delivery window, so each offset group gets one tour.
  * Each tour is cut into sectors short enough for one jet to fly inside the window at cruise TAS. One jet per sector.
  * Fleet size, three ways: dedicated (one jet per sector), reuse (a jet that finishes can start a later sector; instant
    repositioning, so a lower bound), and fluid (jet-hours spread evenly over each window; the absolute floor).

Outputs web/data/routes.json and web/data/routes.bin (layout in routes.json).
"""
import json
import math
import sys
import time
from collections import deque
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pipeline.atmos import tas_from_mach  # noqa: E402
from pipeline.config import hhmm_to_minutes, load_scenario, val  # noqa: E402

R_KM = 6371.0088
WEB = ROOT / "web/data"


# ---------------------------------------------------------------- data
def load_records():
    meta = json.loads((WEB / "records_meta.json").read_text())
    buf = (WEB / "records.bin").read_bytes()
    cols = {f["name"]: np.frombuffer(buf, dtype=f["dtype"], count=f["count"], offset=f["offset"]) for f in meta["layout"]}
    return meta, cols


def unit_vec(lat, lon):
    la, lo = np.radians(lat), np.radians(lon)
    return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], axis=-1)


def vec_to_latlon(v):
    v = v / np.linalg.norm(v, axis=-1, keepdims=True)
    return np.degrees(np.arcsin(np.clip(v[..., 2], -1, 1))), np.degrees(np.arctan2(v[..., 1], v[..., 0]))


def arc_km(p, q):
    c = np.linalg.norm(p - q, axis=-1)
    return 2 * R_KM * np.arcsin(np.clip(c / 2, 0, 1))


# ---------------------------------------------------------------- TSP
def nn_tour(P):
    n = len(P)
    tree = cKDTree(P)
    visited = np.zeros(n, bool)
    tour = np.empty(n, np.int64)
    cur = int(np.argmin(np.arctan2(P[:, 1], P[:, 0])))  # start at the western edge (any start works)
    for step in range(n):
        tour[step] = cur
        visited[cur] = True
        if step == n - 1:
            break
        nxt = -1
        _, idx = tree.query(P[cur], k=min(n, 16))
        for j in np.atleast_1d(idx):
            if not visited[j]:
                nxt = int(j)
                break
        if nxt < 0:
            rem = np.flatnonzero(~visited)
            nxt = int(rem[np.argmin(((P[rem] - P[cur]) ** 2).sum(1))])
        cur = nxt
    return tour


def two_opt(P, tour, k_nbrs):
    """Neighbour-list 2-opt with don't-look bits on a closed tour. P: unit vectors."""
    n = len(tour)
    if n < 5:
        return tour
    px, py, pz = P[:, 0].tolist(), P[:, 1].tolist(), P[:, 2].tolist()
    asin, sqrt = math.asin, math.sqrt

    def d(a, b):
        dx, dy, dz = px[a] - px[b], py[a] - py[b], pz[a] - pz[b]
        c = sqrt(dx * dx + dy * dy + dz * dz) * 0.5
        return asin(c if c < 1 else 1.0)

    _, nb = cKDTree(P).query(P, k=min(n, k_nbrs + 1))
    nbrs = [row[1:].tolist() for row in nb]
    tour = tour.copy()
    pos = np.empty(n, np.int64)
    pos[tour] = np.arange(n)

    def reverse(s, e):  # reverse the cyclic forward segment s..e (positions)
        if s <= e:
            seg = tour[s:e + 1][::-1].copy()
            tour[s:e + 1] = seg
            pos[seg] = np.arange(s, e + 1)
        else:  # wraps: reverse the complement instead (same cycle)
            s2, e2 = e + 1, s - 1
            if s2 <= e2:
                seg = tour[s2:e2 + 1][::-1].copy()
                tour[s2:e2 + 1] = seg
                pos[seg] = np.arange(s2, e2 + 1)

    queue = deque(tour.tolist())
    inq = np.ones(n, bool)
    moves = 0
    while queue:
        a = queue.popleft()
        inq[a] = False
        improved = False
        for fwd in (True, False):
            i = int(pos[a])
            b = int(tour[(i + 1) % n] if fwd else tour[(i - 1) % n])
            dab = d(a, b)
            for c in nbrs[a]:
                dac = d(a, c)
                if dac >= dab:
                    break
                j = int(pos[c])
                e = int(tour[(j + 1) % n] if fwd else tour[(j - 1) % n])
                if c == b or e == a:
                    continue
                delta = dac + d(b, e) - dab - d(c, e)
                if delta < -1e-12:
                    if fwd:
                        reverse(int(pos[b]), int(pos[c]))
                    else:
                        reverse(int(pos[a]), int(pos[e]))
                    for x in (a, b, c, e):
                        if not inq[x]:
                            queue.append(x)
                            inq[x] = True
                    improved = True
                    moves += 1
                    break
            if improved:
                break
    return tour


def open_path(P, cyc):
    """Cut the closed tour at its longest edge."""
    nxt = np.roll(cyc, -1)
    k = int(np.argmax(arc_km(P[cyc], P[nxt])))
    return np.roll(cyc, -(k + 1))


# ---------------------------------------------------------------- clustering
def make_clusters(meta, cols, homes, cdeg, min_homes, merge_max_km):
    grid = meta["grid_deg"]
    k = int(round(cdeg / grid))
    if k < 1 or abs(k * grid - cdeg) > 1e-9:
        raise ValueError("cluster_deg must be a whole multiple of grid_deg")
    offs = np.array([z["off_start"] for z in meta["zones"]], dtype=np.int64)
    off = offs[cols["tz"]]
    crow, ccol = cols["cell_row"].astype(np.int64) // k, cols["cell_col"].astype(np.int64) // k
    ncc = int(math.ceil(meta["n_cols"] / k))
    key = (off + 1000) * 10_000_000 + crow * ncc + ccol
    ukey, rec_cl = np.unique(key, return_inverse=True)
    lat = 90 - (cols["cell_row"] + 0.5) * grid
    lon = -180 + (cols["cell_col"] + 0.5) * grid
    V = unit_vec(lat, lon)
    w = np.where(homes > 0, homes, 1e-9 * cols["pop"])
    nc = len(ukey)
    cen = np.zeros((nc, 3))
    np.add.at(cen, rec_cl, V * w[:, None])
    cen /= np.linalg.norm(cen, axis=1, keepdims=True)
    ch = np.bincount(rec_cl, weights=homes, minlength=nc)
    c_off = (ukey // 10_000_000) - 1000

    # merge small clusters into the nearest big one with the same offset
    final = np.arange(nc)
    merge_km = []
    for o in np.unique(c_off):
        idx = np.flatnonzero(c_off == o)
        big = idx[ch[idx] >= min_homes]
        if len(big) == 0:
            big = idx[[int(np.argmax(ch[idx]))]]
        small = np.setdiff1d(idx, big)
        if len(small):
            _, j = cKDTree(cen[big]).query(cen[small])
            dist = arc_km(cen[small], cen[big[j]])
            ok = dist <= merge_max_km  # farther ones stay as their own (tiny) stop
            final[small[ok]] = big[j[ok]]
            merge_km.extend(dist[ok].tolist())
    keep = np.unique(final)
    remap = -np.ones(nc, np.int64)
    remap[keep] = np.arange(len(keep))
    rec_final = remap[final[rec_cl]]
    homes_k = np.bincount(rec_final, weights=homes, minlength=len(keep))
    pop_k = np.bincount(rec_final, weights=cols["pop"].astype(np.float64), minlength=len(keep))
    # land area: each 0.25-degree cell counted once per cluster (a cell can hold several country/zone records)
    cell = cols["cell_row"].astype(np.int64) * meta["n_cols"] + cols["cell_col"].astype(np.int64)
    pair = np.unique(rec_final.astype(np.int64) * (meta["n_rows"] * meta["n_cols"]) + cell)
    p_cl, p_cell = pair // (meta["n_rows"] * meta["n_cols"]), pair % (meta["n_rows"] * meta["n_cols"])
    p_lat = 90 - (p_cell // meta["n_cols"] + 0.5) * grid
    cell_km2 = (grid * 111.32) ** 2 * np.cos(np.radians(p_lat))
    area_k = np.bincount(p_cl, weights=cell_km2, minlength=len(keep))
    return {
        "vec": cen[keep], "off": c_off[keep], "homes": homes_k, "rec_cluster": rec_final,
        "pop": pop_k, "area_km2": area_k, "rec_vec": V,
        "n_before_merge": nc, "merged": int(nc - len(keep)),
        "merge_km_max": float(max(merge_km) if merge_km else 0.0),
        "merge_km_p99": float(np.percentile(merge_km, 99) if merge_km else 0.0),
    }


# ---------------------------------------------------------------- lane reach
def seg_dist_km(p, a, b):
    """Great-circle distance (km) from points p to segments a-b (all unit vectors, row-wise)."""
    n = np.cross(a, b)
    nn = np.linalg.norm(n, axis=1)
    out = np.minimum(arc_km(p, a), arc_km(p, b))
    ok = nn > 1e-12
    n[ok] /= nn[ok, None]
    xt = np.abs(np.arcsin(np.clip((p * n).sum(1), -1, 1))) * R_KM
    # foot of the perpendicular lies inside the segment if it is on the a->b side of both ends
    foot = p - (p * n).sum(1)[:, None] * n
    inside = ok & ((np.cross(a, foot) * n).sum(1) >= 0) & ((np.cross(foot, b) * n).sum(1) >= 0)
    out[inside] = np.minimum(out[inside], xt[inside])
    return out


def node_reach_km(cl, order, gid, cell_half_diag_km):
    """For each route node: the largest distance from any of its records to the jet path through that node.
    The path through node i is the leg in from node i-1 and the leg out to node i+1 (same group)."""
    n = len(order)
    pos = np.empty(n, np.int64)
    pos[order] = np.arange(n)  # cluster -> route position
    V = cl["vec"][order]
    prev = np.arange(n) - 1
    nxt = np.arange(n) + 1
    prev[0] = 0
    nxt[-1] = n - 1
    same_prev = np.r_[False, gid[1:] == gid[:-1]]
    same_next = np.r_[gid[1:] == gid[:-1], False]
    prev = np.where(same_prev, prev, np.arange(n))
    nxt = np.where(same_next, nxt, np.arange(n))
    rp = pos[cl["rec_cluster"]]  # record -> route position
    P = cl["rec_vec"]
    d_in = seg_dist_km(P, V[prev[rp]], V[rp])
    d_out = seg_dist_km(P, V[rp], V[nxt[rp]])
    d = np.minimum(d_in, d_out) + cell_half_diag_km
    reach = np.zeros(n)
    np.maximum.at(reach, rp, d)
    return reach


# ---------------------------------------------------------------- one full run
def run(sc, meta, cols, homes, cdeg, verbose=True):
    t0 = time.time()
    cfg = sc["routes"]
    v_ms = tas_from_mach(val(sc, "fleet.sr72s.cruise_mach"), val(sc, "fleet.sr72s.cruise_alt_m"))
    v_kmmin = v_ms * 60 / 1000
    dw = sc["delivery_window"]
    s_loc, e_loc = hhmm_to_minutes(dw["local_start"]["value"]), hhmm_to_minutes(dw["local_end"]["value"])
    win = (e_loc - s_loc) % 1440
    use = cfg["window_use_fraction"]["value"]
    cap_km = v_kmmin * win * use

    cl = make_clusters(meta, cols, homes, cdeg, cfg["cluster_min_homes"]["value"], cfg["cluster_merge_max_km"]["value"])
    groups, order_all, visit_all, group_all = [], [], [], []
    for o in sorted(np.unique(cl["off"]).tolist(), reverse=True):
        idx = np.flatnonzero(cl["off"] == o)
        P = cl["vec"][idx]
        if len(idx) >= 3:
            nn = nn_tour(P)
            nn_len = float(arc_km(P[nn], P[np.roll(nn, -1)]).sum())
            cyc = two_opt(P, nn, cfg["two_opt_neighbors"]["value"])
            path = open_path(P, cyc)
        else:
            path = np.arange(len(idx))
            nn_len = None
        seg = arc_km(P[path[:-1]], P[path[1:]]) if len(path) > 1 else np.zeros(0)
        cum = np.concatenate([[0.0], np.cumsum(seg)])
        L = float(cum[-1])
        start = s_loc - o
        end = start + win
        # sectors: k equal-length pieces, cut at nodes, each <= cap
        k = max(1, math.ceil(L / cap_km))
        while True:
            cuts = [0]
            for m in range(1, k):
                cuts.append(int(np.searchsorted(cum, L * m / k)))
            cuts.append(len(path))
            cuts = sorted(set(cuts))
            lens = [float(cum[cuts[i + 1] - 1] - cum[cuts[i]]) for i in range(len(cuts) - 1)]
            if max(lens) <= cap_km + 1e-6 or k > len(path):
                break
            k += 1
        chunks = []
        visit = np.empty(len(path))
        base = len(order_all) and sum(len(x) for x in order_all)
        for i in range(len(cuts) - 1):
            a, b = cuts[i], cuts[i + 1]
            local = cum[a:b] - cum[a]
            visit[a:b] = start + local / v_kmmin
            chunks.append({"first": base + a, "last": base + b - 1, "length_km": lens[i],
                           "t_start": start, "t_end": start + lens[i] / v_kmmin})
        order_all.append(idx[path])
        visit_all.append(visit)
        group_all.append(np.full(len(path), len(groups)))
        groups.append({"off": o, "start": start, "end": end, "clusters": int(len(idx)),
                       "homes": float(cl["homes"][idx].sum()), "length_km": L, "nn_length_km": nn_len,
                       "jets": len(chunks), "jet_hours": L / v_kmmin / 60, "chunks": chunks})
        if verbose:
            print(f"  UTC{o/60:+6.2f}  {len(idx):6d} clusters  NN {nn_len or 0:10,.0f} km  2-opt {L:10,.0f} km"
                  f"  {len(chunks):3d} jets  ({time.time()-t0:.0f}s)")

    order = np.concatenate(order_all)
    visit = np.concatenate(visit_all)
    gid = np.concatenate(group_all)

    # fleet
    chunks = [c for g in groups for c in g["chunks"]]
    dedicated = len(chunks)
    events = sorted([(c["t_start"], 1) for c in chunks] + [(c["t_end"], -1) for c in chunks])
    busy = peak = 0
    for _, dlt in events:
        busy += dlt
        peak = max(peak, busy)
    t_lo = min(g["start"] for g in groups)
    t_hi = max(g["end"] for g in groups)
    ts = np.arange(t_lo, t_hi + 1, 10.0)
    busy_ts = np.zeros_like(ts)
    fluid_ts = np.zeros_like(ts)
    for c in chunks:
        busy_ts += (ts >= c["t_start"]) & (ts < c["t_end"])
    for g in groups:
        fluid_ts += ((ts >= g["start"]) & (ts < g["end"])) * (g["jet_hours"] * 60 / win)
    total_km = sum(g["length_km"] for g in groups)
    out = {
        "cluster_deg": cdeg, "v_ms": v_ms, "window_min": win, "sector_cap_km": cap_km,
        "clusters": int(len(order)), "clusters_before_merge": cl["n_before_merge"], "merged": cl["merged"],
        "merge_km_max": cl["merge_km_max"], "merge_km_p99": cl["merge_km_p99"],
        "route_km": total_km, "jet_hours": total_km / v_kmmin / 60,
        "fleet_dedicated": dedicated, "fleet_reuse": peak, "fleet_fluid": float(math.ceil(fluid_ts.max())),
        "groups": groups,
        "timeseries": {"t": ts.tolist(), "busy": busy_ts.tolist(), "fluid": fluid_ts.round(2).tolist()},
        "seconds": time.time() - t0,
    }
    return out, cl, order, visit, gid


def write_variant(name, res, cl, order, visit, gid, meta):
    lat, lon = vec_to_latlon(cl["vec"][order])
    inv = np.empty(len(order), np.int64)
    inv[order] = np.arange(len(order))
    rc = cl["rec_cluster"]
    reach = node_reach_km(cl, order, gid, meta["grid_deg"] * 111.32 / math.sqrt(2))
    density = cl["pop"][order] / np.maximum(cl["area_km2"][order], 1e-9)
    res["reach_km_max"] = float(reach.max())
    res["reach_km_p99"] = float(np.percentile(reach, 99))
    cols_out = {
        "lat": lat.astype("<f4"), "lon": lon.astype("<f4"),
        "homes": cl["homes"][order].astype("<f4"),
        "visit_min": visit.astype("<f4"),
        "group": gid.astype("<u2"),
        "record_node": inv[rc].astype("<u4"),  # record -> node index (route order), for live recompute in the app
        "reach_km": reach.astype("<f4"),  # farthest home from the jet path through this node (present glide check)
        "density": density.astype("<f4"),  # people per km2 of populated land in the cluster (sonic boom layer)
    }
    layout, off, blob = [], 0, bytearray()
    for cname, arr in cols_out.items():
        b = arr.tobytes()
        pad = (-off) % 4
        blob += b"\0" * pad
        off += pad
        layout.append({"name": cname, "dtype": arr.dtype.str, "offset": off, "count": len(arr)})
        blob += b
        off += len(b)
    (WEB / f"{name}.bin").write_bytes(bytes(blob))
    res["layout"] = layout
    res["time_base_utc"] = meta["time_base_utc"]
    (WEB / f"{name}.json").write_text(json.dumps(res, separators=(",", ":")))
    print(f"wrote {name}: {res['clusters']:,} nodes, reach max {reach.max():.0f} km, p99 {np.percentile(reach, 99):.0f} km")


def main():
    sc = load_scenario()
    meta, cols = load_records()
    cfg = sc["routes"]
    cs = np.array([c["child_share"] for c in meta["countries"]])
    f = np.array([c["visit_share_default"] / c["kids_per_household_default"] for c in meta["countries"]])
    homes = cols["children"].astype(np.float64) * f[cols["ctry"]]
    N = homes.sum()

    # --- rooftop estimates
    bhh = cfg["bhh_constant"]["value"]
    rooftop = float(bhh * (np.sqrt(cs * f)[cols["ctry"]] * cols["sqrt_pa"]).sum())
    A = cfg["land_area_km2"]["value"]
    even = math.sqrt(N * A)
    even_bhh = bhh * even

    cdeg = cfg["cluster_deg"]["value"]
    print(f"Default run, cluster {cdeg} deg")
    res, cl, order, visit, gid = run(sc, meta, cols, homes, cdeg)

    # --- hand checks
    lat, _ = vec_to_latlon(cl["vec"])
    side = cdeg * 111.32 * np.sqrt(np.cos(np.radians(lat)))  # geometric-mean side of each cluster square
    hand_tour = float(side.sum())
    hand_jets = sum(math.ceil(g["length_km"] / res["sector_cap_km"]) for g in res["groups"])
    hand_jets_frac = res["route_km"] / res["sector_cap_km"]
    alt = val(sc, "fleet.sr72s.cruise_alt_m")
    t_hand = 216.65 + 0.001 * (alt - 20000)  # ISA lapse +1 K/km above 20 km (geometric ~ geopotential here)
    v_hand = val(sc, "fleet.sr72s.cruise_mach") * math.sqrt(1.4 * 287.05 * t_hand)
    res["hand_checks"] = [
        {"name": "Cruise TAS, Mach 6 at 24 km", "hand_text": f"{v_hand:,.0f} m/s", "sim_text": f"{res['v_ms']:,.0f} m/s",
         "hand": v_hand, "sim": res["v_ms"], "diff_pct": 100 * (res["v_ms"] - v_hand) / v_hand,
         "how": f"T = 216.65 + (24 - 20) K = {t_hand:.2f} K, a = sqrt(1.4 x 287 x T) = {v_hand/6:.1f} m/s, x 6"},
        {"name": "Cluster tour length", "hand_text": f"{hand_tour/1e6:.2f} M km", "sim_text": f"{res['route_km']/1e6:.2f} M km",
         "hand": hand_tour, "sim": res["route_km"], "diff_pct": 100 * (res["route_km"] - hand_tour) / hand_tour,
         "how": "One cluster side per cluster (a tour through a filled grid of squares); 2-opt is longer where clusters are scattered"},
        {"name": "Jets (dedicated sectors)", "hand_text": f"{hand_jets}", "sim_text": f"{res['fleet_dedicated']}",
         "hand": hand_jets, "sim": res["fleet_dedicated"], "diff_pct": 100 * (res["fleet_dedicated"] - hand_jets) / hand_jets,
         "how": f"Sum over offset groups of ceil(route / (TAS x window)) = ceil(L / {res['sector_cap_km']:,.0f} km); fractional total {hand_jets_frac:.1f}"},
    ]
    res["estimates"] = {
        "homes": N, "even_km": even, "even_bhh_km": even_bhh, "rooftop_real_km": rooftop,
        "land_area_km2": A, "bhh_constant": bhh,
    }

    # --- sanity checks
    rc = cl["rec_cluster"]
    checks = {}
    counts = np.bincount(order, minlength=len(order))
    checks["every_cluster_visited_once"] = bool((counts == 1).all())
    checks["every_record_in_a_cluster"] = bool((rc >= 0).all())
    homes_in_clusters = float(cl["homes"].sum())
    checks["homes_conserved"] = bool(abs(homes_in_clusters - N) / N < 1e-6)
    late = 0
    for g_i, g in enumerate(res["groups"]):
        m = gid == g_i
        late += int(((visit[m] < g["start"] - 1e-6) | (visit[m] > g["end"] + 1e-6)).sum())
    checks["visits_outside_window"] = late
    checks["max_sector_km"] = max(c["length_km"] for g in res["groups"] for c in g["chunks"])
    # turn feasibility: a heading change th at radius r uses r*tan(th/2) of each adjacent leg
    n_g = val(sc, "fleet.sr72s.max_load_factor_g")
    r_turn = res["v_ms"] ** 2 / (9.80665 * math.sqrt(n_g ** 2 - 1)) / 1000
    V = cl["vec"][order]
    tight = total = 0
    for g in res["groups"]:
        for c in g["chunks"]:
            if c["last"] - c["first"] < 2:
                continue
            A, B, C = V[c["first"]:c["last"] - 1], V[c["first"] + 1:c["last"]], V[c["first"] + 2:c["last"] + 1]
            u, w = A - B, C - B
            lu, lw = np.linalg.norm(u, axis=1), np.linalg.norm(w, axis=1)
            turn = np.pi - np.arccos(np.clip((u * w).sum(1) / np.maximum(lu * lw, 1e-15), -1, 1))
            need = r_turn * np.tan(np.minimum(turn, 3.1) / 2)
            tight += int((need > np.minimum(lu, lw) * R_KM / 2).sum())
            total += len(turn)
    checks["turn_radius_km"] = r_turn
    checks["tight_turn_share"] = tight / max(1, total)
    checks["sector_cap_km"] = res["sector_cap_km"]
    res["checks"] = checks

    # --- sensitivity to cluster size
    sens = [{"cluster_deg": cdeg, "clusters": res["clusters"], "route_km": res["route_km"],
             "fleet_dedicated": res["fleet_dedicated"], "fleet_reuse": res["fleet_reuse"], "fleet_fluid": res["fleet_fluid"]}]
    for d in cfg["sensitivity_cluster_degs"]["value"]:
        print(f"Sensitivity run, cluster {d} deg")
        r2 = run(sc, meta, cols, homes, d, verbose=False)[0]
        print(f"  {r2['clusters']:,} clusters, {r2['route_km']/1e6:.2f} M km, {r2['fleet_dedicated']} jets ({r2['seconds']:.0f}s)")
        sens.append({k: r2[k] for k in ("cluster_deg", "clusters", "route_km", "fleet_dedicated", "fleet_reuse", "fleet_fluid")})
    res["sensitivity"] = sorted(sens, key=lambda x: x["cluster_deg"])

    write_variant("routes", res, cl, order, visit, gid, meta)
    print(json.dumps({k: res[k] for k in ("clusters", "merged", "merge_km_max", "merge_km_p99", "route_km", "jet_hours",
                                            "fleet_dedicated", "fleet_reuse", "fleet_fluid", "v_ms", "sector_cap_km")}, indent=1))
    print(json.dumps(res["estimates"], indent=1))
    print(json.dumps(checks, indent=1))
    for h in res["hand_checks"]:
        print(f"{h['name']}: hand {h['hand_text']} sim {h['sim_text']} ({h['diff_pct']:+.1f}%)")

    # --- Stage 5 layer 2 (present release): coarser release lanes, the gliders cover the strip either side
    ldeg = val(sc, "layers.present_release.lane_cluster_deg")
    print(f"Lane routes, cluster {ldeg} deg")
    r2, cl2, o2, v2, g2 = run(sc, meta, cols, homes, ldeg, verbose=False)
    r2["checks"] = {"every_cluster_visited_once": bool((np.bincount(o2, minlength=len(o2)) == 1).all()),
                    "homes_conserved": bool(abs(float(cl2["homes"].sum()) - N) / N < 1e-6)}
    write_variant("routes_lanes", r2, cl2, o2, v2, g2, meta)


if __name__ == "__main__":
    main()
