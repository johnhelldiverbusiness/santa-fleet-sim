// Stage 6: the support fleet, sized from one simulated night.
// E-25 command regions, RQ-24 weather scouting, the Tinsel relay network, HH-28 rescue cover, C-26 resupply and
// C-27 crew shuttles. Everything is computed from the night's own aircraft positions, times and bases.
// Units: km, minutes, kg. ctx is built at the end of runNight (engine.js).

const v = (o) => o.value;
const R_KM = 6371.0088;
const DEG = Math.PI / 180;

// ---------------------------------------------------------------- geometry helpers
const latOf = (p) => Math.asin(Math.max(-1, Math.min(1, p[2]))) / DEG;
const lonOf = (p) => Math.atan2(p[1], p[0]) / DEG;

// points thinned to one per grid cell, keeping the earliest and latest time seen in the cell
export function thin(points, deg) {
  const cells = new Map();
  for (const p of points) {
    const key = Math.round(latOf(p.vec) / deg) * 100000 + Math.round(lonOf(p.vec) / deg);
    const c = cells.get(key);
    if (!c) cells.set(key, { vec: p.vec, t0: p.t0 ?? p.t, t1: p.t1 ?? p.t, kind: p.kind, n: 1 });
    else { c.t0 = Math.min(c.t0, p.t0 ?? p.t); c.t1 = Math.max(c.t1, p.t1 ?? p.t); c.n++; }
  }
  return [...cells.values()];
}

// candidate -> points within radius, using a lat/lon bucket index
export function coverLists(points, cands, radiusKm, arcKm) {
  const g = 2; // bucket size, degrees
  const buckets = new Map();
  points.forEach((p, i) => {
    const row = Math.min(Math.floor(180 / g) - 1, Math.floor((latOf(p.vec) + 90) / g)); // the pole goes in the last row
    const key = row * 1000 + (Math.floor((lonOf(p.vec) + 180) / g) % Math.floor(360 / g));
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(i);
  });
  const rDeg = radiusKm / 111.19;
  return cands.map((c) => {
    const lat = latOf(c), lon = lonOf(c);
    const r0 = Math.max(0, Math.floor((lat - rDeg + 90) / g)), r1 = Math.min(Math.floor(180 / g) - 1, Math.floor((lat + rDeg + 90) / g));
    const cosMin = Math.cos(Math.min(89.9, Math.max(Math.abs(lat - rDeg), Math.abs(lat + rDeg)) > 90 ? 90 : Math.max(Math.abs(lat - rDeg), Math.abs(lat + rDeg))) * DEG);
    const lonSpan = cosMin < 0.05 || rDeg / cosMin >= 180 ? 180 : rDeg / cosMin;
    const nLon = Math.floor(360 / g);
    const out = [];
    for (let r = r0; r <= r1; r++) {
      const cA = Math.floor((lon - lonSpan + 180) / g), cB = Math.floor((lon + lonSpan + 180) / g);
      const seen = new Set();
      for (let cc = cA; cc <= cB; cc++) {
        const col = ((cc % nLon) + nLon) % nLon;
        if (seen.has(col)) continue;
        seen.add(col);
        const b = buckets.get(r * 1000 + col);
        if (!b) continue;
        for (const i of b) if (arcKm(c, points[i].vec) <= radiusKm) out.push(i);
      }
    }
    return Int32Array.from(out);
  });
}

// greedy set multicover with lazy gains: pick candidates until every point is covered `need` times (or no candidate
// helps). weight[c] < 1 makes a candidate preferred (e.g. an existing base). Returns chosen candidate indices.
export function greedyCover(nPoints, lists, need, weight = null) {
  const rem = new Int32Array(nPoints).fill(need);
  const gain = (c) => { let s = 0; for (const i of lists[c]) if (rem[i] > 0) s++; return s / (weight ? weight[c] : 1); };
  // max-heap of [gain, c]
  const heap = [];
  const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] >= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last; let i = 0;
      for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] > heap[m][0]) m = l; if (r < heap.length && heap[r][0] > heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; }
    }
    return top;
  };
  lists.forEach((_, c) => { const g0 = gain(c); if (g0 > 0) push([g0, c]); });
  const chosen = [];
  while (heap.length) {
    const [, c] = pop();
    const gNow = gain(c);
    if (gNow <= 0) continue;
    if (heap.length && gNow < heap[0][0] - 1e-12) { push([gNow, c]); continue; }
    chosen.push(c);
    for (const i of lists[c]) if (rem[i] > 0) rem[i]--;
  }
  let short = 0; for (let i = 0; i < nPoints; i++) if (rem[i] > 0) short++;
  return { chosen, uncovered: short };
}

// capacitated cover: each chosen station controls at most `cap` aircraft (nearest first). Greedy by gain.
export function capacitatedCover(nPoints, lists, cap, weight, cand, pts, arcKm) {
  const left = new Uint8Array(nPoints).fill(1);
  let remaining = nPoints;
  const chosen = [], usedC = new Uint8Array(lists.length);
  while (remaining > 0) {
    let best = -1, bg = 0;
    for (let c = 0; c < lists.length; c++) {
      if (usedC[c]) continue;
      let g = 0; for (const i of lists[c]) if (left[i]) g++;
      g = Math.min(g, cap) / weight[c];
      if (g > bg) { bg = g; best = c; }
    }
    if (best < 0) break;
    usedC[best] = 1; chosen.push(best);
    const mine = [...lists[best]].filter((i) => left[i]).sort((a, b) => arcKm(cand[best], pts[a].vec) - arcKm(cand[best], pts[b].vec)).slice(0, cap);
    for (const i of mine) { left[i] = 0; remaining--; }
  }
  return { chosen, uncovered: remaining };
}

// continuous on-station cover over [t0, t1] by sorties of `slice` minutes overlapping by `handover`, flown from base
// `b` with `transit` minutes each way. Returns the sorties as fleet tasks.
export function stationSorties(t0, t1, slice, handover, b, transit, extra = {}) {
  const out = [];
  let s = t0;
  for (;;) {
    const e = Math.min(t1, s + slice);
    out.push({ dep_base: b, arr_base: b, t_dep: s - transit, t_arr: e + transit, on0: s, on1: e, ...extra });
    if (e >= t1) break;
    s = e - handover;
  }
  return out;
}

// ---------------------------------------------------------------- the support fleet
export function supportFleet(ctx) {
  const { sc, on, bases, baseVec, nearest, arcKm, slerp, unit, assignAircraft, assignCrews } = ctx;
  const S = sc.support;
  const crewC = sc.layers.crew;
  const spareShare = on.spares ? v(sc.layers.spares.spare_share) : 0;
  const t0 = Date.now();

  // ---- where and when aircraft are tonight: route nodes, tanker tracks, transit legs
  const pts = [];
  for (const s of ctx.sectors) for (let i = s.n0; i <= s.n1; i++) {
    const t = ctx.plannedVisits[i]; // standby sites and relays are placed before the night, on the plan
    if (Number.isFinite(t)) pts.push({ vec: ctx.V[i], t, kind: 'route' });
  }
  const nRoute = pts.length;
  for (const tr of ctx.tracks) if (tr.first != null) pts.push({ vec: tr.vec, t0: tr.first - 30, t1: tr.last + 30, kind: 'track' });
  const legPts = (a, b, ta, tb) => {
    const d = arcKm(a, b), n = Math.max(1, Math.ceil(d / 250));
    for (let k = 0; k <= n; k++) pts.push({ vec: slerp(a, b, k / n), t: ta + ((tb - ta) * k) / n, kind: 'transit' });
  };
  for (const s of ctx.sectors) {
    legPts(baseVec[s.base_dep], ctx.V[s.n0], s.t_depart, s.t_start);
    legPts(ctx.V[s.n1], baseVec[s.planned.base_arr], s.t_end, s.planned.t_land);
  }
  for (const b of bases) pts.push({ vec: baseVec[b.id], t0: -Infinity, t1: Infinity, kind: 'base' });

  const res = {};

  // ---- E-25 Polaris: every 30 min, the fewest E-25 stations whose radar circles cover every airborne aircraft.
  // Stations are kept where they can be (an E-25 moves at Mach 0.75 between steps), new ones launch from the nearest
  // base, and an E-25 hands over to a fresh one when its on-station slice or crew duty runs out.
  {
    const P = S.e25, R = v(P.region_radius_km), vE = v(P.cruise_kmh) / 60, hand = v(P.handover_min), step = v(P.step_min);
    const cap = v(P.mission_crew) * v(P.aircraft_per_controller);
    const aug = v(P.augmented_duty_h) * 60, pre = v(crewC.preflight_min), post = v(crewC.postflight_min);
    const live = (t) => {
      const out = [];
      for (const s of ctx.sectors) {
        if (t < s.t_depart || t >= s.t_land || s.failed?.grounded) continue;
        const endT = s.failed ? s.failed.t : s.t_end, landT = s.failed ? s.failed.t_land : s.t_land;
        const endV = ctx.V[s.failed ? s.failed.node : s.n1], landV = baseVec[s.failed ? s.failed.abort_base : s.base_arr];
        if (t < s.t_start) out.push(slerp(baseVec[s.base_dep], ctx.V[s.n0], (t - s.t_depart) / Math.max(1e-6, s.t_start - s.t_depart)));
        else if (t >= endT) out.push(slerp(endV, landV, Math.min(1, (t - endT) / Math.max(1e-6, landT - endT))));
        else {
          let lo = s.n0, hi = s.n1; // last node visited by t
          while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ctx.visits[m] <= t) lo = m; else hi = m; }
          const ta = ctx.visits[lo], tb = ctx.visits[Math.min(lo + 1, s.n1)];
          out.push(Number.isFinite(ta) && Number.isFinite(tb) && tb > ta ? slerp(ctx.V[lo], ctx.V[lo + 1], Math.min(1, (t - ta) / (tb - ta))) : ctx.V[lo]);
        }
      }
      for (const so of ctx.sorties) {
        if (t < so.depart || t >= so.home) continue;
        const tv = ctx.tracks[so.track].vec, bv = baseVec[so.base], hv = baseVec[so.land_base ?? so.base];
        if (t < so.arrive) out.push(slerp(bv, tv, (t - so.depart) / Math.max(1e-6, so.arrive - so.depart)));
        else if (t <= so.leave) out.push(tv);
        else out.push(slerp(tv, hv, (t - so.leave) / Math.max(1e-6, so.home - so.leave)));
      }
      return out;
    };
    const tA = Math.min(...ctx.sectors.map((s) => s.t_depart), ...ctx.sorties.map((s) => s.depart));
    const tB = Math.max(...ctx.sectors.map((s) => s.t_land), ...ctx.sorties.map((s) => s.home));
    let active = []; // E-25s on station: { vec, since, sortieStart, base, path }
    const done = [], counts = [];
    let maxGap = 0, coveredAll = true, peakLoad = 0;
    for (let t = Math.floor(tA / step) * step; t <= tB + step; t += step) {
      const ac = live(t).map((vec) => ({ vec }));
      if (!ac.length) { for (const e of active) { e.until = t; done.push(e); } active = []; counts.push([t, 0, 0]); continue; }
      // candidates: where active E-25s can be by now (they stay put or move toward traffic), plus the aircraft themselves
      const reachMove = vE * step;
      const cand = [...active.map((e) => e.vec), ...ac.map((a) => a.vec)];
      const weight = cand.map((_, i) => (i < active.length ? 0.7 : 1));
      const lists = coverLists(ac, cand, R, arcKm);
      const { chosen, uncovered } = capacitatedCover(ac.length, lists, cap, weight, cand, ac, arcKm);
      if (uncovered) coveredAll = false;
      const next = [], used = new Set();
      // keep an E-25 if its station is chosen; move one to a new station within a step's flight; else launch a new one
      const newSt = [];
      for (const c of chosen) {
        if (c < active.length) { used.add(c); next.push(active[c]); } else newSt.push(cand[c]);
      }
      for (const st of newSt) {
        let bi = -1, bd = Infinity;
        active.forEach((e, i) => { if (used.has(i)) return; const d = arcKm(e.vec, st); if (d <= reachMove && d < bd) { bd = d; bi = i; } });
        if (bi >= 0) { used.add(bi); active[bi].vec = st; next.push(active[bi]); }
        else {
          const [b, d] = nearest(st);
          next.push({ vec: st, since: t, sortieStart: t, base: b, launchKm: d, path: [] });
        }
      }
      active.forEach((e, i) => { if (!used.has(i)) { e.until = t; done.push(e); } });
      // handover: an E-25 whose slice is used up is replaced at the same station by a fresh one
      active = [];
      for (const e of next) {
        const [b, d] = nearest(e.vec);
        const slice = Math.min(v(P.on_station_h) * 60, aug - pre - post - (e.launchKm + d) / vE);
        if (t - e.sortieStart >= slice - hand) {
          e.until = t + hand; e.landKm = d; done.push(e);
          active.push({ vec: e.vec, since: t, sortieStart: t, base: b, launchKm: d, path: [] });
        } else active.push(e);
      }
      for (const e of active) e.path.push([t, latOf(e.vec), lonOf(e.vec)]);
      counts.push([t, active.length, ac.length]);
      for (const a of ac) { let d = Infinity; for (const e of active) d = Math.min(d, arcKm(e.vec, a.vec)); maxGap = Math.max(maxGap, d); }
      peakLoad = Math.max(peakLoad, Math.ceil(ac.length / Math.max(1, active.length)));
    }
    for (const e of active) { e.until = tB + step; done.push(e); }
    const tasks = done.filter((e) => e.path.length).map((e) => {
      const last = e.path.at(-1), lv = unit(last[1], last[2]), [lb, ld] = nearest(lv);
      return { dep_base: e.base, arr_base: lb, t_dep: e.sortieStart - e.launchKm / vE, t_arr: e.until + ld / vE, on0: e.sortieStart, on1: e.until, path: e.path };
    });
    const fleet = assignAircraft(tasks, baseVec, (km) => km / vE, v(P.turnaround_min));
    const sortieMin = tasks.map((x) => x.t_arr - x.t_dep);
    const crewPer = v(P.mission_crew) + v(P.flight_crew);
    res.e25 = {
      radius_km: R, capacity: cap, step_min: step, peak_on_station: Math.max(0, ...counts.map((c) => c[1])), counts,
      max_aircraft_to_e25_km: maxGap, all_covered: coveredAll,
      sorties: tasks.map((x) => ({ ac: x.ac, dep_base: x.dep_base, arr_base: x.arr_base, t_dep: x.t_dep, t_arr: x.t_arr, on0: x.on0, on1: x.on1, path: x.path })),
      aircraft: fleet.fleet.length, spares: Math.ceil(spareShare * fleet.fleet.length), ferries: fleet.ferries.length,
      flight_hours: sortieMin.reduce((a, b) => a + b, 0) / 60,
      tanker_contacts: sortieMin.filter((m) => m / 60 > v(P.unrefuelled_h)).length,
      crews: tasks.length, elves: tasks.length * crewPer, crew_per_sortie: crewPer,
      longest_duty_min: Math.max(0, ...sortieMin) + pre + post, duty_limit_min: aug,
      jet_fuel_kg: (sortieMin.reduce((a, b) => a + b, 0) / 60) * v(P.own_burn_kg_h),
    };
  }

  // ---- RQ-24 Snowglobe: scout every tanker track and every region 1-2 h before first use
  {
    const P = S.rq24, vR = v(P.cruise_kmh) / 60, endur = v(P.endurance_h) * 60;
    const early = v(P.lead_early_min), late = v(P.lead_late_min);
    const jobs = [];
    ctx.tracks.forEach((tr) => { if (tr.first != null) jobs.push({ vec: tr.vec, open: tr.first - early, close: tr.first - late, dwell: v(P.dwell_track_min), what: `track ${tr.name}` }); });
    // the route ahead, one job per weather cell (the GFS grid the forecast was taken on), before the first jet arrives
    for (const c of thin(pts.filter((p) => p.kind === 'route'), v(P.scout_cell_deg))) {
      jobs.push({ vec: c.vec, open: c.t0 - early, close: c.t0 - late, dwell: v(P.dwell_region_min), what: 'route cell' });
    }
    jobs.sort((a, b) => a.close - b.close);
    const drones = [];
    let lateJobs = 0;
    for (const j of jobs) {
      let best = null, bestT = Infinity;
      for (const d of drones) {
        if (d.retired) continue;
        const arrive = Math.max(j.open, d.free + arcKm(d.pos, j.vec) / vR);
        const done = arrive + j.dwell;
        // it must still get home within its endurance
        const home = done + nearest(j.vec)[1] / vR;
        if (arrive > j.close || home - d.launch > endur) continue;
        const travel = arcKm(d.pos, j.vec); // the closest drone that can make it, so the others stay spread out
        if (travel < bestT) { bestT = travel; best = d; }
      }
      if (!best) {
        const [b, dkm] = nearest(j.vec);
        const arrive = j.open, launch = arrive - dkm / vR;
        best = { id: drones.length + 1, base: b, launch, free: launch, pos: baseVec[b], path: [[launch, latOf(baseVec[b]), lonOf(baseVec[b])]], jobs: 0 };
        drones.push(best);
      }
      const arriveAt = Math.max(j.open, best.free + arcKm(best.pos, j.vec) / vR);
      if (arriveAt > j.close + 1e-9) lateJobs++;
      best.path.push([arriveAt, latOf(j.vec), lonOf(j.vec)]);
      best.free = arriveAt + j.dwell;
      best.path.push([best.free, latOf(j.vec), lonOf(j.vec)]);
      best.pos = j.vec; best.jobs++;
    }
    for (const d of drones) {
      const [b, dkm] = nearest(d.pos);
      d.land = d.free + dkm / vR; d.land_base = b;
      d.path.push([d.land, latOf(baseVec[b]), lonOf(baseVec[b])]);
    }
    const hours = drones.reduce((a, d) => a + (d.land - d.launch), 0) / 60;
    res.rq24 = {
      jobs: jobs.length, late_jobs: lateJobs, drones: drones.length, spares: Math.ceil(spareShare * drones.length),
      longest_flight_h: Math.max(0, ...drones.map((d) => (d.land - d.launch) / 60)), endurance_h: endur / 60,
      flight_hours: hours, operators: Math.ceil(hours / 12) * v(P.operators_per_drone),
      paths: drones.map((d) => ({ id: d.id, base: d.base, land_base: d.land_base, launch: d.launch, land: d.land, jobs: d.jobs, path: d.path })),
    };
  }

  // ---- Tinsel relays: fewest drones so every route point, track and base is linked by `coverage` relays
  {
    const P = S.tinsel, R = v(P.link_radius_km), need = v(P.coverage), thinDeg = 0.5;
    const all = thin(pts, thinDeg);
    const rEff = R - thinDeg * 111.19 * 0.71;
    // candidates: the points themselves and a 2-degree lattice near them
    const lat2 = thin(all, 2).map((c) => {
      const la = Math.round(latOf(c.vec) / 2) * 2, lo = Math.round(lonOf(c.vec) / 2) * 2;
      return unit(la, lo);
    });
    const cvec = [...all.map((p) => p.vec), ...lat2];
    const lists = coverLists(all, cvec, rEff, arcKm);
    const { chosen, uncovered } = greedyCover(all.length, lists, need);
    const relays = chosen.map((c) => cvec[c]);
    // a point the greedy could not cover `need` times (too few distinct candidates nearby) gets extra relays over it
    {
      const l0 = coverLists(all, relays, rEff, arcKm), cnt0 = new Int32Array(all.length);
      for (const l of l0) for (const i of l) cnt0[i]++;
      for (let i = 0; i < all.length; i++) {
        if (cnt0[i] >= need) continue;
        const add = need - cnt0[i];
        for (let k = 0; k < add; k++) relays.push(all[i].vec);
        // count the new relays for the neighbours too
        for (let q = 0; q < all.length; q++) if (arcKm(all[q].vec, all[i].vec) <= rEff) cnt0[q] += add;
      }
    }
    // exact pass on every (unthinned) point: a point still short (thinning error) gets relays placed over it
    {
      const fl0 = coverLists(pts, relays, R, arcKm), c0 = new Int32Array(pts.length);
      for (const l of fl0) for (const i of l) c0[i]++;
      for (let i = 0; i < pts.length; i++) {
        if (c0[i] >= need) continue;
        const add = need - c0[i];
        for (let k = 0; k < add; k++) relays.push(pts[i].vec);
        for (let q = 0; q < pts.length; q++) if (arcKm(pts[q].vec, pts[i].vec) <= R) c0[q] += add;
      }
    }
    // exact check on every (unthinned) point
    const fullLists = coverLists(pts, relays, R, arcKm);
    const cnt = new Int32Array(pts.length);
    for (const l of fullLists) for (const i of l) cnt[i]++;
    let under = 0, single = 0;
    for (let i = 0; i < pts.length; i++) { if (cnt[i] < need) under++; if (cnt[i] < 1) single++; }
    res.tinsel = {
      relays: relays.length, spares: Math.ceil(v(P.spare_share) * relays.length), radius_km: R, coverage: need,
      points: pts.length, points_under: under, points_uncovered: single, greedy_short: uncovered,
      sites: relays.map((c) => [latOf(c), lonOf(c)]),
    };
  }

  // ---- HH-28 Guardian: rescue sites on land so every route point is within the response time; airborne alert
  // orbits (refuelled from KC-25s) for points no land site can reach
  {
    const P = S.hh28, vH = v(P.cruise_kmh) / 60;
    const reach = (v(P.response_h) * 60 - v(P.launch_min)) * vH;
    const thinDeg = 1;
    const route = thin(pts.filter((p) => p.kind !== 'base'), thinDeg);
    const rEff = reach - thinDeg * 111.19 * 0.71;
    // candidates: every base, plus land cells (every 2nd cell of the base-candidate grid)
    const landC = ctx.cands.filter((c, i) => i % 2 === 0);
    const cvec = [...baseVec, ...landC.map((c) => c.vec)];
    const weight = cvec.map((_, i) => (i < baseVec.length ? 0.9 : 1)); // prefer existing bases a little
    const lists = coverLists(route, cvec, rEff, arcKm);
    const { chosen } = greedyCover(route.length, lists, 1, weight);
    const covered = new Uint8Array(route.length);
    for (const c of chosen) for (const i of lists[c]) covered[i] = 1;
    const sites = chosen.map((c) => (c < baseVec.length
      ? { lat: latOf(cvec[c]), lon: lonOf(cvec[c]), base: c, name: bases[c].name }
      : { lat: landC[c - baseVec.length].lat, lon: landC[c - baseVec.length].lon, base: null, name: `Rescue site (${landC[c - baseVec.length].name})` }));
    // exact pass: thinned cells whose points are all within reach of a chosen site count as covered; any cell with a
    // point beyond reach of every site goes to the airborne orbits
    const siteV0 = chosen.map((c) => cvec[c]);
    for (const p of pts) {
      if (p.kind === 'base') continue;
      let ok = false;
      for (const q of siteV0) if (arcKm(p.vec, q) <= reach) { ok = true; break; }
      if (!ok) {
        // find this point's cell and mark it uncovered, using the point itself as the cell's representative
        let bi = -1, bd = Infinity;
        route.forEach((r, i) => { const d = arcKm(r.vec, p.vec); if (d < bd) { bd = d; bi = i; } });
        if (bi >= 0) { covered[bi] = 0; route[bi] = { ...route[bi], vec: p.vec }; }
      }
    }
    // airborne orbits for the rest: cover the leftover points with orbit centres at the points themselves
    const left = route.filter((_, i) => !covered[i]);
    const orbits = [];
    const orbitTasks = [];
    if (left.length) {
      const l2 = coverLists(left, left.map((p) => p.vec), rEff, arcKm);
      const { chosen: oc } = greedyCover(left.length, l2, 1);
      const endur = v(P.orbit_endurance_h) * 60;
      oc.forEach((c, k) => {
        const mem = l2[c];
        let a = Infinity, b = -Infinity;
        for (const i of mem) { a = Math.min(a, left[i].t0); b = Math.max(b, left[i].t1); }
        const vec = left[c].vec, [bb, dkm] = nearest(vec);
        const transit = dkm / vH;
        // an orbit far out is reached with a KC-25 top-up on the way; on-station time per sortie is the endurance
        const so = stationSorties(a - 30, b + 30, Math.max(60, endur), 20, bb, transit, { orbit: k });
        orbitTasks.push(...so);
        orbits.push({ id: k, lat: latOf(vec), lon: lonOf(vec), base: bb, base_km: dkm, t_on: a - 30, t_off: b + 30, sorties: so.length });
      });
    }
    const of = assignAircraft(orbitTasks, baseVec, (km) => km / vH, v(P.orbit_turnaround_min));
    // exact check on every route point: nearest site or orbit within reach
    const siteVec = sites.map((s) => unit(s.lat, s.lon)).concat(orbits.map((o) => unit(o.lat, o.lon)));
    let outside = 0, worst = 0;
    for (const p of pts) {
      if (p.kind === 'base') continue;
      let d = Infinity; for (const q of siteVec) d = Math.min(d, arcKm(p.vec, q));
      worst = Math.max(worst, d);
      if (d > reach + 1e-6) outside++;
    }
    const perSite = v(P.per_site);
    res.hh28 = {
      reach_km: reach, sites, orbits, site_aircraft: sites.length * perSite, orbit_aircraft: of.fleet.length,
      aircraft: sites.length * perSite + of.fleet.length, spares: Math.ceil(spareShare * of.fleet.length),
      orbit_sorties: orbitTasks.length, tanker_contacts: orbitTasks.filter((t) => t.t_arr - t.t_dep > v(P.orbit_endurance_h) * 60).length,
      points_outside: outside, worst_km: worst,
      crews: sites.length * perSite * 2 + orbitTasks.length, elves: (sites.length * perSite * 2 + orbitTasks.length) * v(P.crew),
    };
  }

  // ---- C-26 Sleighlifter: pre-season stockpile by air from North Pole HQ (Stage 7 adds ships and production sites)
  {
    const P = S.c26, pay = v(P.payload_kg), vC = v(P.cruise_kmh) / 60;
    const res2 = v(P.reserve_share);
    let hours = 0, trips = 0, tonnes = 0, fuelBurn = 0, elvesCarried = 0;
    const perBase = ctx.basesOut.map((b) => {
      const fuel = (b.special_fuel_kg + b.jet_fuel_kg) * (1 + res2);
      const kit = b.jets_based * v(P.kit_per_jet_kg) + b.tankers_based * v(P.kit_per_tanker_kg);
      const elves = (ctx.crew?.starts || []).filter((c) => c.base === b.id).reduce((a, c) => a + c.seats, 0);
      const kg = b.hq ? 0 : fuel + kit + elves * v(P.kg_per_elf); // HQ is supplied directly by the production sites (Stage 7)
      const n = Math.ceil(kg / pay);
      const d = arcKm(baseVec[0], baseVec[b.id]);
      const rt = (2 * d) / vC + v(P.turnaround_min);
      hours += (n * rt) / 60; trips += n; tonnes += kg / 1000;
      fuelBurn += n * ((2 * d) / vC / 60) * v(P.own_burn_kg_h);
      elvesCarried += b.hq ? 0 : elves;
      return { base: b.id, kg, trips: n, km: d, elves: b.hq ? 0 : elves };
    });
    const capacity = v(P.days) * v(P.hours_per_day);
    const pre = Math.ceil(hours / capacity);
    res.c26 = {
      tonnes, trips, flight_hours: hours, preseason_aircraft: pre, elves_deployed: elvesCarried, night_standby: v(P.night_standby),
      aircraft: Math.max(pre, v(P.night_standby)), spares: Math.ceil(spareShare * Math.max(pre, v(P.night_standby))),
      jet_fuel_kg: fuelBurn, per_base: perBase,
      runway_m: v(P.runway_m),
    };
  }

  // ---- C-27 Sugarplum: carries rested crews to the base of their second duty during the night, and keeps a standby
  // pool for crews a jet suddenly needs. (Crews deploy to their bases weeks ahead on the C-26 resupply flights.)
  {
    const P = S.c27, seats = v(P.seats), vS = v(P.cruise_kmh) / 60, board = v(P.board_min), win = v(P.group_window_min);
    const range = v(P.range_km), stop = v(P.fuel_stop_min);
    const rideKm = (km) => board + km / vS + Math.max(0, Math.ceil(km / range) - 1) * stop;
    const moves = (ctx.crew?.moves || []).filter((m) => m.why === 'swap').sort((a, b) => a.from - b.from || a.to - b.to || a.ready - b.ready);
    const flights = [];
    let cur = null;
    for (const m of moves) {
      const ride = rideKm(arcKm(baseVec[m.from], baseVec[m.to]));
      const latest = m.need - ride;
      if (cur && cur.from === m.from && cur.to === m.to && cur.seats + m.seats <= seats
        && Math.max(cur.dep, m.ready) <= Math.min(cur.latest, latest) && m.ready - cur.first <= win) {
        cur.dep = Math.max(cur.dep, m.ready); cur.latest = Math.min(cur.latest, latest); cur.seats += m.seats; cur.crews++;
      } else { cur = { from: m.from, to: m.to, dep: m.ready, latest, first: m.ready, seats: m.seats, crews: 1, ride }; flights.push(cur); }
    }
    const tasks = flights.map((f) => ({ dep_base: f.from, arr_base: f.to, t_dep: f.dep, t_arr: f.dep + f.ride }));
    const fl = assignAircraft(tasks, baseVec, (km) => rideKm(km), v(P.turnaround_min));
    tasks.forEach((t, i) => { flights[i].ac = t.ac; });
    const lateSwap = flights.filter((f) => f.dep > f.latest + 1e-9).length;
    const standby = v(P.night_standby);
    const aircraft = fl.fleet.length + standby;
    res.c27 = {
      swaps: moves.length, swap_shuttles: flights.length, swap_aircraft: fl.fleet.length, standby,
      aircraft, spares: Math.ceil(spareShare * aircraft), late_shuttles: lateSwap,
      flight_hours: tasks.reduce((a, t) => a + (t.t_arr - t.t_dep), 0) / 60,
      crews: tasks.length + standby, elves: (tasks.length + standby) * v(P.crew), flights,
    };
  }

  // ---- totals
  const types = ['e25', 'rq24', 'tinsel', 'c26', 'hh28', 'c27'];
  const count = (k) => (k === 'tinsel' ? res.tinsel.relays : k === 'rq24' ? res.rq24.drones : res[k].aircraft);
  res.totals = {
    aircraft: types.reduce((a, k) => a + count(k), 0),
    spares: types.reduce((a, k) => a + (res[k].spares || 0), 0),
    crewed_elves: res.e25.elves + res.hh28.elves + res.c27.elves,
    operators: res.rq24.operators,
    kc25_contacts: res.e25.tanker_contacts + res.hh28.tanker_contacts,
  };
  res.checks = {
    rescue_points_outside: res.hh28.points_outside,
    tinsel_points_under: res.tinsel.points_under,
    rq24_late_jobs: res.rq24.late_jobs,
    rq24_over_endurance: res.rq24.paths.filter((d) => d.land - d.launch > v(S.rq24.endurance_h) * 60 + 1e-6).length,
    e25_max_km: res.e25.max_aircraft_to_e25_km, e25_radius_km: res.e25.radius_km, e25_all_covered: res.e25.all_covered,
    e25_over_duty: res.e25.longest_duty_min > res.e25.duty_limit_min + 1e-6 ? 1 : 0,
    c27_late: res.c27.late_shuttles,
  };
  res.seconds = (Date.now() - t0) / 1000;
  return res;
}

function peakOf(iv) {
  const ev = [];
  for (const [s, e] of iv) { ev.push([s, 1]); ev.push([e, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let c = 0, p = 0;
  for (const [, d] of ev) { c += d; p = Math.max(p, c); }
  return p;
}
