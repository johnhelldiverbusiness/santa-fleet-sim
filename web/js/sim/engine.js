// The fleet engine: one night of Operation Silent Night for a scenario and a set of realism layers.
// Stage 4 logic is a port of pipeline/build_fleet.py (kept as the reference; tests compare the two).
// Runs in a Web Worker in the app and directly under Node in the tests. Times are minutes after time_base_utc.
import { tasFromMach } from '../atmos.js';
import { supportFleet } from './support.js';
import { logistics } from './logistics.js';
import { jetModel, modeChange, glider, boomSummary, heatSummary, sr71BurnKgH } from './physics.js';

export const R_KM = 6371.0088;
const LAYERS = ['present_release', 'sonic_boom', 'heat', 'crew', 'refuel', 'weather', 'airspace', 'spares', 'reindeer'];
export const LAYER_NAMES = {
  present_release: 'Present release (glide lanes)', sonic_boom: 'Sonic booms', heat: 'Heat and cool-down',
  crew: 'Crew duty limits', refuel: 'Refueling and tankers', weather: 'Weather', airspace: 'Airspace',
  spares: 'Spares and failures', reindeer: 'Reindeer (ceremonial)',
};
const v = (o) => o.value;

// ---------------------------------------------------------------- geometry
export const unit = (lat, lon) => {
  const a = (lat * Math.PI) / 180, b = (lon * Math.PI) / 180;
  return [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)];
};
export const toLatLon = (p) => {
  const n = Math.hypot(p[0], p[1], p[2]);
  return [(Math.asin(Math.max(-1, Math.min(1, p[2] / n))) * 180) / Math.PI, (Math.atan2(p[1], p[0]) * 180) / Math.PI];
};
export function arcKm(a, b) {
  const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(x * x + y * y + z * z) / 2));
}
export function slerp(a, b, f) {
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const om = Math.acos(dot);
  if (om < 1e-12) return a.slice();
  const s = Math.sin(om), ka = Math.sin((1 - f) * om) / s, kb = Math.sin(f * om) / s;
  return [ka * a[0] + kb * b[0], ka * a[1] + kb * b[1], ka * a[2] + kb * b[2]];
}
const norm = (p) => { const n = Math.hypot(p[0], p[1], p[2]); return [p[0] / n, p[1] / n, p[2] / n]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// initial true bearing (deg, 0 = north) from a to b
function bearing(a, b) {
  const [la1, lo1] = toLatLon(a), [la2, lo2] = toLatLon(b);
  const p1 = (la1 * Math.PI) / 180, p2 = (la2 * Math.PI) / 180, dl = ((lo2 - lo1) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
// distance (km) from point p to great-circle segment a-b
export function segDistKm(p, a, b) {
  let n = cross(a, b);
  const nn = Math.hypot(...n);
  let d = Math.min(arcKm(p, a), arcKm(p, b));
  if (nn < 1e-12) return d;
  n = [n[0] / nn, n[1] / nn, n[2] / nn];
  const s = dot(p, n);
  const foot = norm([p[0] - s * n[0], p[1] - s * n[1], p[2] - s * n[2]]);
  if (dot(cross(a, foot), n) >= 0 && dot(cross(foot, b), n) >= 0) d = Math.min(d, Math.abs(Math.asin(Math.max(-1, Math.min(1, s)))) * R_KM);
  return d;
}

// ---------------------------------------------------------------- seeded random numbers (mulberry32)
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- winds (GFS grid, bilinear in space, linear in time)
export function windSampler(W) {
  if (!W) return null;
  const { nlat, nlon, lat0, lon0, dlat, dlon, t_min: T } = W;
  const at = (arr, ti, i, j) => arr[(ti * nlat + i) * nlon + (((j % nlon) + nlon) % nlon)];
  return (field, lat, lon, t) => {
    const A = W[field];
    let k = 0;
    while (k < T.length - 2 && T[k + 1] <= t) k++;
    const ft = Math.max(0, Math.min(1, (t - T[k]) / (T[k + 1] - T[k])));
    const y = Math.max(0, Math.min(nlat - 1.0001, (lat - lat0) / dlat));
    const x = (((lon - lon0) % 360) + 360) % 360 / dlon;
    const i = Math.floor(y), j = Math.floor(x), fy = y - i, fx = x - j;
    const bil = (ti) => (at(A, ti, i, j) * (1 - fx) + at(A, ti, i, j + 1) * fx) * (1 - fy)
      + (at(A, ti, i + 1, j) * (1 - fx) + at(A, ti, i + 1, j + 1) * fx) * fy;
    return bil(k) * (1 - ft) + bil(k + 1) * ft;
  };
}

// ---------------------------------------------------------------- k-median base placement
// Greedy k-median then swap passes (as build_fleet.choose_bases). With coarseStep > 1 the search runs on every
// coarseStep-th 1-degree cell, then each base is refined among the fine cells around it.
function chooseBases(demand, weights, cands, hq, k, passes, coarseStep) {
  const nd = demand.length;
  const W = Float64Array.from(weights);
  const dHq = Float64Array.from(demand, (p) => arcKm(p, hq));
  const pool = coarseStep > 1 ? cands.map((c, i) => i).filter((i) => cands[i].coarse) : cands.map((c, i) => i);
  const np = pool.length;
  const M = new Float32Array(np * nd); // candidate-major: M[j * nd + i]
  for (let j = 0; j < np; j++) {
    const c = cands[pool[j]].vec, o = j * nd;
    for (let i = 0; i < nd; i++) M[o + i] = arcKm(demand[i], c);
  }
  const costWith = (base, j) => {
    let s = 0;
    const o = j * nd;
    for (let i = 0; i < nd; i++) { const d = M[o + i], b = base[i]; s += (d < b ? d : b) * W[i]; }
    return s;
  };
  const chosen = [], isChosen = new Uint8Array(np);
  const cur = Float64Array.from(dHq);
  for (let s = 0; s < k; s++) {
    let best = -1, bc = Infinity;
    for (let j = 0; j < np; j++) { if (isChosen[j]) continue; const c = costWith(cur, j); if (c < bc) { bc = c; best = j; } }
    chosen.push(best); isChosen[best] = 1;
    const o = best * nd;
    for (let i = 0; i < nd; i++) if (M[o + i] < cur[i]) cur[i] = M[o + i];
  }
  let bestCost = 0;
  for (let i = 0; i < nd; i++) bestCost += cur[i] * W[i];
  const base = new Float64Array(nd);
  for (let p = 0; p < passes; p++) {
    let improved = false;
    for (let pos = 0; pos < k; pos++) {
      base.set(dHq);
      chosen.forEach((c, q) => { if (q === pos) return; const o = c * nd; for (let i = 0; i < nd; i++) if (M[o + i] < base[i]) base[i] = M[o + i]; });
      let best = chosen[pos], bc = bestCost;
      for (let j = 0; j < np; j++) {
        if (isChosen[j] && j !== chosen[pos]) continue;
        const c = costWith(base, j);
        if (c < bc - 1e-6) { bc = c; best = j; }
      }
      if (best !== chosen[pos]) { isChosen[chosen[pos]] = 0; isChosen[best] = 1; chosen[pos] = best; bestCost = bc; improved = true; }
    }
    if (!improved) break;
  }
  const sel = chosen.map((j) => pool[j]);
  if (coarseStep > 1) {
    const col = (c) => Float64Array.from(demand, (p) => arcKm(p, cands[c].vec));
    const cols = sel.map(col);
    const reach = coarseStep * 111.32 * 1.5;
    for (let pos = 0; pos < k; pos++) {
      const c0 = cands[sel[pos]];
      base.set(dHq);
      cols.forEach((cc, q) => { if (q !== pos) for (let i = 0; i < nd; i++) if (cc[i] < base[i]) base[i] = cc[i]; });
      let best = sel[pos], bc = Infinity, bestCol = cols[pos];
      for (let c = 0; c < cands.length; c++) {
        if (Math.abs(cands[c].lat - c0.lat) > coarseStep + 1e-9 || arcKm(cands[c].vec, c0.vec) > reach) continue;
        if (sel.includes(c) && c !== sel[pos]) continue;
        const cc = col(c);
        let s = 0;
        for (let i = 0; i < nd; i++) s += (cc[i] < base[i] ? cc[i] : base[i]) * W[i];
        if (s < bc) { bc = s; best = c; bestCol = cc; }
      }
      sel[pos] = best; cols[pos] = bestCol; bestCost = bc;
    }
  }
  return { chosen: sel, cost: bestCost };
}

// minimum aircraft for intervals at one place
function peakOverlap(iv) {
  const ev = [];
  for (const [s, e] of iv) { ev.push([s, 1]); ev.push([e, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let c = 0, p = 0;
  for (const [, d] of ev) { c += d; p = Math.max(p, c); }
  return p;
}

// greedy fleet assignment with repositioning between bases (port of build_fleet.assign_aircraft)
function assignAircraft(tasks, baseVec, ferryMin, turnaround, closed = null) {
  const nb = baseVec.length;
  const D = new Float64Array(nb * nb);
  for (let a = 0; a < nb; a++) for (let b = 0; b < nb; b++) D[a * nb + b] = arcKm(baseVec[a], baseVec[b]);
  const order = tasks.map((_, i) => i).sort((a, b) => tasks[a].t_dep - tasks[b].t_dep || a - b);
  const fleet = [], ferries = [];
  for (const ti of order) {
    const t = tasks[ti];
    let best = null, bk = null;
    for (const ac of fleet) {
      const fm = ac.base !== t.dep_base ? ferryMin(D[ac.base * nb + t.dep_base]) : 0;
      if (closed && fm > 0 && closed(ac.base, t.t_dep - fm)) continue;
      if (ac.avail + fm <= t.t_dep + 1e-9) {
        const key = [fm, -ac.avail];
        if (!best || key[0] < bk[0] || (key[0] === bk[0] && key[1] < bk[1])) { best = ac; bk = key; }
      }
    }
    if (!best) {
      best = { id: fleet.length + 1, base: t.dep_base, avail: -1e18, tasks: [], home: t.dep_base };
      fleet.push(best);
    } else if (best.base !== t.dep_base) {
      const km = D[best.base * nb + t.dep_base], fm = ferryMin(km);
      ferries.push({ ac: best.id, from: best.base, to: t.dep_base, km, t_dep: t.t_dep - fm, t_arr: t.t_dep, minutes: fm });
    }
    best.tasks.push(ti);
    t.ac = best.id;
    best.base = t.arr_base;
    best.avail = t.t_arr + (t.turn ?? turnaround);
  }
  return { fleet, ferries };
}

// crews: a crew starts duty preflight before its first flight, may fly more flights from where it lands while the
// whole duty (to postflight after the last landing) stays under the limit. After a rest it can start another duty,
// at the base where it is or, carried by a C-27 shuttle, at another base (opts.rideMin(from, to); null = no shuttles).
function assignCrews(flights, dutyMin, preMin, postMin, opts = {}) {
  const restMin = opts.restMin ?? Infinity, ride = opts.rideMin || null;
  const order = flights.map((_, i) => i).sort((a, b) => flights[a].t_dep - flights[b].t_dep);
  const crews = [], moves = [];
  let over = 0, longest = 0, duties = 0;
  for (const fi of order) {
    const f = flights[fi];
    let best = null, how = null, bestKey = Infinity;
    for (const c of crews) {
      // 1: carry on the current duty from where the crew is
      if (c.base === f.dep && c.free <= f.t_dep + 1e-9 && f.t_arr + postMin - c.start <= dutyMin + 1e-9) {
        const key = -c.free; // prefer the crew that became free last, keeping the others free for earlier needs
        if (!how || how !== 'same' || key < bestKey) { best = c; how = 'same'; bestKey = key; }
        continue;
      }
      if (how === 'same') continue;
      const rested = c.end + restMin;
      // 2: a new duty after rest, at this base
      if (c.base === f.dep && rested <= f.t_dep - preMin + 1e-9) {
        if (how !== 'rest' || rested > bestKey) { best = c; how = 'rest'; bestKey = rested; }
        continue;
      }
      // 3: a new duty after rest, shuttled in from another base
      if (ride && how !== 'rest' && c.base !== f.dep) {
        const r = ride(c.base, f.dep);
        if (rested + r <= f.t_dep - preMin + 1e-9 && (how !== 'ride' || r < bestKey)) { best = c; how = 'ride'; bestKey = r; }
      }
    }
    if (!best) { best = { id: crews.length + 1, start: f.t_dep - preMin, base: f.dep, home: f.dep, firstStart: f.t_dep - preMin, free: 0, end: -Infinity, flights: 0, duties: 0 }; crews.push(best); how = 'new'; }
    if (how !== 'same') {
      if (how === 'ride') moves.push({ crew: best.id, from: best.base, to: f.dep, ready: best.end + restMin, need: f.t_dep - preMin, ride: bestKey });
      best.start = f.t_dep - preMin; best.duties++; duties++;
    }
    best.flights++;
    best.base = f.arr;
    best.free = f.t_arr + postMin; // a crew can step onto another aircraft once debriefed
    best.end = f.t_arr + postMin;
    f.crew = best.id;
    const duty = best.end - best.start;
    longest = Math.max(longest, duty);
    if (duty > dutyMin + 1e-9) over++;
  }
  // crews that finish away from their home base (where they live and eat) are flown home after debrief
  const starts = crews.map((c) => ({ crew: c.id, base: c.home, start: c.firstStart }));
  const returns = crews.filter((c) => c.base !== c.home).map((c) => ({ crew: c.id, from: c.base, to: c.home, ready: c.end, need: c.end + (opts.returnWithinMin ?? 360) }));
  return { crews: crews.length, duties, moves, returns, starts, longestDutyMin: longest, overLimit: over };
}

// ---------------------------------------------------------------- inputs
export function prepareInputs(raw) {
  const prep = (R) => {
    const { info, cols } = R;
    const n = cols.lat.length;
    const V = new Array(n);
    for (let i = 0; i < n; i++) V[i] = unit(cols.lat[i], cols.lon[i]);
    const groups = info.groups.map(() => ({ first: Infinity, last: -1 }));
    for (let i = 0; i < n; i++) { const g = groups[cols.group[i]]; g.first = Math.min(g.first, i); g.last = Math.max(g.last, i); }
    for (const g of groups) {
      g.cum = new Float64Array(g.last - g.first + 1);
      for (let i = g.first + 1; i <= g.last; i++) g.cum[i - g.first] = g.cum[i - 1 - g.first] + arcKm(V[i - 1], V[i]);
    }
    return { info, cols, n, V, groups };
  };
  const deg = raw.cands.deg, step = 3;
  const cands = raw.cands.cells.map(([lat, lon, code, name]) => {
    const r = Math.round((90 - lat) / deg - 0.5), c = Math.round((lon + 180) / deg - 0.5);
    return { lat, lon, code, name, vec: unit(lat, lon), coarse: r % step === 1 && c % step === 1 };
  });
  return { routes: prep(raw.routes), lanes: raw.lanes ? prep(raw.lanes) : null, cands, candDeg: deg, coarseStep: step,
    corridors: raw.corridors, winds: raw.winds, windAt: windSampler(raw.winds) };
}

// ---------------------------------------------------------------- the run
export function runNight(scIn, inputs, opts = {}) {
  const t0 = Date.now();
  const prof = {};
  let tp = Date.now();
  const lap = (k) => { const n = Date.now(); prof[k] = (prof[k] || 0) + (n - tp); tp = n; };
  const sc = scIn;
  const on = {};
  for (const L of LAYERS) on[L] = !!(sc.layers[L] && v(sc.layers[L].enabled));
  if (on.weather && !inputs.winds) on.weather = false;
  const R = on.present_release && inputs.lanes ? inputs.lanes : inputs.routes;
  const { info, cols, V, groups } = R;
  const s72 = sc.fleet.sr72s, k25 = sc.tankers.kc25;
  const notes = [];

  // ---- models
  const air = sc.layers.airspace, boomC = sc.layers.sonic_boom;
  const baseCruise = { mach: v(s72.cruise_mach), alt: v(s72.cruise_alt_m), ld: v(s72.cruise_lift_to_drag), eta: v(s72.cruise_overall_efficiency) };
  const models = [jetModel(sc)]; // 0 = delivery cruise (east level when airspace is on)
  if (on.airspace) {
    models[0] = jetModel(sc, { ...baseCruise, alt: v(air.east_alt_m) });
    models.push(jetModel(sc, { ...baseCruise, alt: v(air.west_alt_m) })); // 1 = west level
  }
  const boom = boomSummary(sc);
  let quietIdx = -1;
  if (on.sonic_boom && v(boomC.mode) === 'slow' && boom.needs_slowdown) {
    quietIdx = models.length;
    models.push(jetModel(sc, { mach: v(boomC.quiet_mach), alt: v(boomC.quiet_alt_m), ld: v(boomC.quiet_lift_to_drag), eta: v(boomC.quiet_efficiency) }));
  }
  const m0 = models[0];
  const changes = models.map((a) => models.map((b) => (a === b ? { dt: 0, dfuel: 0 } : modeChange(sc, a, b))));
  const glid = on.present_release ? glider(sc, { alt: m0.cruise.alt, v: m0.v }) : null;
  const tf = glid ? glid.flight_min : 0; // presents land this long after release
  const heat = heatSummary(sc, m0, m0.landT);
  const service = v(s72.ground_turnaround_min);
  const jetTurn = service + (on.heat ? heat.cooldown_min : 0);
  const fuelOn = on.refuel;
  const vT = (tasFromMach(v(k25.cruise_mach), v(k25.cruise_alt_m)) * 60) / 1000; // km/min
  const cyc0 = m0.cycle;

  // turn check: a 2 g turn at cruise TAS has radius r = v^2 / (g sqrt(n^2 - 1)). Cutting a corner of heading change th
  // passes r (1/cos(th/2) - 1) inside the node; with present release the gliders cover that if it is within the
  // node's spare reach (cross-range minus the farthest home's distance from the path).
  const nG = v(s72.max_load_factor_g), rTurn = (m0.v * m0.v) / (9.80665 * Math.sqrt(nG * nG - 1)) / 1000;
  let turns = 0, tight = 0, turnKm = 0;
  const turnExtra = new Float64Array(R.n);
  groups.forEach((g) => {
    for (let i = g.first + 1; i < g.last; i++) {
      const a = V[i - 1], b = V[i], c = V[i + 1];
      const tin = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), tout = norm([c[0] - b[0], c[1] - b[1], c[2] - b[2]]);
      const th = Math.acos(Math.max(-1, Math.min(1, dot(tin, tout))));
      if (!(th > 1e-6)) continue;
      turns++;
      const dev = th > Math.PI * 0.999 ? Infinity : rTurn * (1 / Math.cos(th / 2) - 1);
      const slack = glid ? glid.crossrange_km - cols.reach_km[i] : 0;
      const legIn = arcKm(a, b), legOut = arcKm(b, c);
      if (glid) {
        if (dev > slack) {
          tight++;
          // fly a wider loop: out past the node and back, capped at a half circle
          const extra = Math.min(2 * (dev - Math.max(0, slack)), Math.PI * rTurn);
          turnExtra[i] = extra; turnKm += extra;
        }
      } else if (rTurn * Math.tan(th / 2) > Math.min(legIn, legOut) / 2) tight++;
    }
  });
  const turnCheck = { radius_km: rTurn, turns, tight, share: turns ? tight / turns : 0, extra_km: turnKm, priced: !!glid };

  // ---- legs: ground distance, mode, time, fuel
  const nN = R.n;
  const legKm = new Float64Array(nN), legT = new Float64Array(nN), legF = new Float64Array(nN), legMode = new Int8Array(nN);
  const sidestep = new Float64Array(nN);
  let sidestepKm = 0, sidestepNodes = 0, windGain = 0, quietKm = 0;
  if (glid) {
    for (let i = 0; i < nN; i++) {
      const x = Math.max(0, cols.reach_km[i] - glid.crossrange_km);
      if (x > 0) { sidestep[i] = 2 * x; sidestepKm += 2 * x; sidestepNodes++; }
    }
  }
  const dens = cols.density, thr = v(boomC.populated_density_per_km2);
  groups.forEach((g, gi) => {
    const start = info.groups[gi].start - tf;
    let tNom = start;
    for (let j = g.first; j < g.last; j++) {
      const geo = g.cum[j + 1 - g.first] - g.cum[j - g.first];
      let km = geo + sidestep[j + 1] + (j === g.first ? sidestep[j] : 0) + turnExtra[j + 1];
      let mi = 0;
      if (on.airspace && bearing(V[j], V[j + 1]) >= 180) mi = 1;
      if (quietIdx >= 0 && Math.max(dens[j], dens[j + 1]) >= thr) mi = quietIdx;
      const m = models[mi];
      let gs = m.v;
      if (on.weather) {
        const mid = norm([V[j][0] + V[j + 1][0], V[j][1] + V[j + 1][1], V[j][2] + V[j + 1][2]]);
        const [la, lo] = toLatLon(mid);
        const th = (bearing(V[j], V[j + 1]) * Math.PI) / 180;
        const w = inputs.windAt('uc', la, lo, tNom) * Math.sin(th) + inputs.windAt('vc', la, lo, tNom) * Math.cos(th);
        gs = m.v + w;
        windGain += (km * 1000) / m.v - (km * 1000) / gs;
      }
      legKm[j] = km;
      legT[j] = (km * 1000) / gs / 60;
      legF[j] = m.burn * legT[j] * 60;
      legMode[j] = mi;
      if (mi === quietIdx) quietKm += km;
      tNom += legT[j];
    }
  });

  // presents leave the belly doors at a limited rate: a jet lingers where a cluster has more homes than it can
  // release in its half of the legs either side (present release layer only)
  let dwellMin = 0, ratePeak = 0;
  if (glid) {
    const rate = v(sc.layers.present_release.release_rate_max_per_s);
    groups.forEach((g) => {
      for (let i = g.first; i <= g.last; i++) {
        const tin = i > g.first ? legT[i - 1] : 0, tout = i < g.last ? legT[i] : 0;
        const have = ((tin + tout) / 2) * 60, need = cols.homes[i] / rate;
        if (need > have) {
          // 'have' counts half of each adjacent leg, so the leg into the node grows by twice the shortfall
          const extra = (2 * (need - have)) / 60, j = i > g.first ? i - 1 : i;
          if (j < g.last) { legF[j] += (legF[j] / Math.max(legT[j], 1e-12)) * extra; legT[j] += extra; dwellMin += extra; }
        }
      }
      for (let i = g.first; i <= g.last; i++) {
        const tin = i > g.first ? legT[i - 1] : 0, tout = i < g.last ? legT[i] : 0;
        const have = ((tin + tout) / 2) * 60;
        if (have > 0) ratePeak = Math.max(ratePeak, cols.homes[i] / have);
      }
    });
  }


  // ---- sector walk (generalised build_fleet.sectorize: per-leg speed, fuel and mode; refuels at bingo)
  const crewC = sc.layers.crew;
  const dutyMin = v(crewC.duty_limit_h) * 60, preMin = v(crewC.preflight_min), postMin = v(crewC.postflight_min);
  function walk(entryFuel, outMin, reserveAt = () => 0) {
    const sectors = [];
    const visits = new Float64Array(nN).fill(NaN);
    groups.forEach((g, gi) => {
      const G = info.groups[gi];
      // with spares on, a sector's deliveries must end early enough that a spare launched after a failure anywhere
      // along it can still finish its homes inside the window: the reserve is the longest spare call-out
      // (launch + take-off + transit from the nearest base) over the sector's nodes
      const start = G.start - tf, windowEnd = G.end - tf;
      let end = windowEnd;
      let i = g.first;
      while (i <= g.last) {
        let t = start, fuel = entryFuel(i);
        const firstMode = i < g.last ? legMode[i] : 0;
        const mStart = models[firstMode];
        let pre = false;
        if (fuelOn && fuel < mStart.bingo + mStart.burnPerM * 1000 * 50) { pre = true; fuel = mStart.cycle.fuel_after_kg; }
        const cap = on.crew ? dutyMin - preMin - postMin - outMin(i) - v(crewC.return_allowance_min) : Infinity;
        let burned = 0;
        const refuels = [], segs = [];
        visits[i] = t;
        let resv = on.spares ? reserveAt(i) : 0;
        end = windowEnd - resv;
        let pt0 = t, px0 = g.cum[i - g.first], j = i, frac = 0, prevMode = 0;
        let x = px0;
        const gx = (jj, f) => g.cum[jj - g.first] + f * (g.cum[jj + 1 - g.first] - g.cum[jj - g.first]);
        // one refuel excursion from here in cruise condition mm, booked from the fuel actually on board
        const refuelHere = (mm) => {
          const md = models[mm];
          const fc = fuel - md.descFuel - md.joinFuel;
          const [ct, kg, cburn] = md.contact(fc);
          const dur = (md.descT + md.joinT + ct + md.climbT) / 60;
          if (t + dur > end || t + dur - start > cap) return false;
          if (t > pt0) segs.push({ k: 'path', t0: pt0, t1: t, x0: px0, x1: x, m: mm });
          const vec = j < g.last ? slerp(V[j], V[j + 1], frac) : V[j];
          refuels.push({ t, x, vec, fuelBefore: fuel, mode: mm, kg, contactMin: ct / 60, dur });
          segs.push({ k: 'refuel', t0: t, t1: t + dur, x, m: mm, ct: ct / 60 });
          t += dur; burned += md.descFuel + md.joinFuel + cburn + md.climbFuel; fuel = md.usable - md.climbFuel;
          pt0 = t; px0 = x;
          return true;
        };
        while (j < g.last) {
          const mi = legMode[j], m = models[mi];
          const resvNext = on.spares ? Math.max(resv, reserveAt(j + 1)) : 0;
          end = windowEnd - resvNext;
          // change of cruise condition at the start of this leg; refuel first if the change would leave the jet
          // below the new condition's bingo fuel
          const ch = changes[prevMode][mi];
          if (fuelOn && (ch.dt > 0 || ch.dfuel > 0) && fuel - ch.dfuel < m.bingo) {
            if (!refuelHere(prevMode)) break;
          }
          if (ch.dt > 0 || ch.dfuel > 0) {
            if (t + ch.dt > end || (t + ch.dt - start) > cap) break;
            if (t > pt0) segs.push({ k: 'path', t0: pt0, t1: t, x0: px0, x1: x, m: prevMode });
            segs.push({ k: 'change', t0: t, t1: t + ch.dt, x, m: mi });
            t += ch.dt; fuel -= ch.dfuel; burned += ch.dfuel; pt0 = t; px0 = x;
          }
          prevMode = mi;
          let ok = true;
          for (;;) {
            const remT = legT[j] * (1 - frac), remF = legF[j] * (1 - frac);
            if (!fuelOn || fuel - remF >= m.bingo - 1e-9) {
              ok = t + remT <= end + 1e-9 && t + remT - start <= cap + 1e-9;
              break;
            }
            const canF = Math.max(0, fuel - m.bingo), df = canF / legF[j];
            const dtFly = legT[j] * df, cm = m.cycle.total_s / 60;
            if (t + dtFly + cm > end || t + dtFly + cm - start > cap) { ok = false; break; }
            t += dtFly; fuel -= canF; burned += canF; frac += df;
            x = gx(j, frac);
            if (!refuelHere(mi)) { ok = false; break; }
          }
          if (!ok) break;
          const remT = legT[j] * (1 - frac), remF = legF[j] * (1 - frac);
          t += remT; if (fuelOn) { fuel -= remF; } burned += remF;
          j++; frac = 0; x = g.cum[j - g.first];
          visits[j] = t; resv = resvNext;
        }
        if (t > pt0) segs.push({ k: 'path', t0: pt0, t1: t, x0: px0, x1: x, m: prevMode });
        sectors.push({ group: gi, off: G.off, n0: i, n1: j, i0: i, i1: j, t_start: start, t_end: t, window_end: windowEnd, reserve_min: resv,
          x_start: g.cum[i - g.first], x_end: x, pre_topoff: pre, fuel_entry: entryFuel(i), fuel_end: fuelOn ? fuel : Infinity,
          burned_route: burned, refuels, segs, length_km: x - g.cum[i - g.first], end_mode: prevMode, start_mode: firstMode,
          homes: 0 });
        i = j + 1;
      }
    });
    return { sectors, visits };
  }
  const takeoffEntry = (dKm, m = m0) => m0.usable - m.toFuel - Math.max(0, dKm - m.toD / 1000) * m.burnPerM * 1000;

  function requestsOf(sectors, post) {
    const req = [];
    sectors.forEach((s, si) => {
      for (const r of s.refuels) {
        const c = models[r.mode].cycle;
        req.push({ sector: si, vec: r.vec, t_contact: r.t + (c.descent_s + c.join_s) / 60, dur: r.contactMin, kg: r.kg, kind: 'route', glide: c.descent_km });
      }
      if (s.pre_topoff) {
        const c = models[s.start_mode].cycle;
        req.push({ sector: si, vec: V[s.n0], t_contact: s.t_start - (c.climb_s + c.contact_s) / 60, dur: c.contact_s / 60, kg: c.transfer_kg, kind: 'pre', glide: c.descent_km });
      }
    });
    return req.concat(post);
  }
  function makeTracks(req, radius) {
    const n = req.length, track = new Int32Array(n).fill(-1), centers = [];
    if (!n) return { centers, track };
    const rad = req.map((r) => Math.min(radius, r.glide ?? radius));
    const nb = req.map((a, i) => req.map((b, k) => k).filter((k) => arcKm(a.vec, req[k].vec) <= Math.min(rad[i], rad[k])));
    const order = req.map((_, i) => i).sort((a, b) => nb[b].length - nb[a].length || a - b);
    for (const seed of order) {
      if (track[seed] >= 0) continue;
      let mem = nb[seed].filter((k) => track[k] < 0);
      // the mean centre must stay within every member's glide; drop the farthest until it does
      for (;;) {
        const c = norm(mem.reduce((a, k) => [a[0] + req[k].vec[0], a[1] + req[k].vec[1], a[2] + req[k].vec[2]], [0, 0, 0]));
        const bad = mem.filter((k) => k !== seed && arcKm(c, req[k].vec) > (req[k].glide ?? Infinity));
        if (!bad.length) break;
        bad.sort((a, b) => arcKm(c, req[b].vec) - arcKm(c, req[a].vec));
        mem = mem.filter((k) => k !== bad[0]);
      }
      const c = [0, 0, 0];
      for (const k of mem) { track[k] = centers.length; c[0] += req[k].vec[0]; c[1] += req[k].vec[1]; c[2] += req[k].vec[2]; }
      centers.push(norm(c));
    }
    return { centers, track };
  }

  // ---- pass 1: take-off under the route
  const spareCall = v(sc.layers.spares.spare_launch_min) + v(sc.layers.spares.reserve_margin_min);
  let { sectors } = walk(() => takeoffEntry(0), () => m0.toT / 60, () => spareCall + m0.toT / 60 + v(sc.layers.spares.pass1_transit_min));
  const radius = v(k25.track_radius_km);
  const req1 = fuelOn ? requestsOf(sectors, []) : [];
  const tr1 = makeTracks(req1, radius);

  lap('pass1');
  // ---- bases
  const bc = sc.bases;
  const hq = unit(v(bc.hq_lat), v(bc.hq_lon));
  const demand = [], w = [];
  const vJ = (m0.v * 60) / 1000;
  for (const s of sectors) { demand.push(V[s.n0], V[s.n1]); w.push(1 / vJ, 1 / vJ); }
  const trKg = tr1.centers.map(() => 0);
  req1.forEach((r, i) => { trKg[tr1.track[i]] += r.kg; });
  tr1.centers.forEach((c, i) => { demand.push(c); w.push((2 * Math.max(1, trKg[i] / v(k25.transferable_fuel_kg))) / vT); });
  const cands = inputs.cands;
  const pick = chooseBases(demand, w, cands, hq, v(bc.forward_count), v(bc.swap_passes), opts.exactBases ? 1 : inputs.coarseStep);
  const regionCount = {};
  const bases = [{ id: 0, code: 'NPHQ', name: 'North Pole HQ', country: 'Arctic', lat: v(bc.hq_lat), lon: v(bc.hq_lon), hq: true }];
  pick.chosen.forEach((c, i) => {
    const k = cands[c];
    regionCount[k.code] = (regionCount[k.code] || 0) + 1;
    bases.push({ id: i + 1, code: `FOB-${k.code}-${regionCount[k.code]}`, name: `FOB-${k.code}-${regionCount[k.code]} (${k.name})`, country: k.name, lat: k.lat, lon: k.lon, hq: false });
  });
  const baseVec = bases.map((b) => unit(b.lat, b.lon));
  const nearest = (p) => {
    let b = 0, d = Infinity;
    baseVec.forEach((q, i) => { const x = arcKm(p, q); if (x < d) { d = x; b = i; } });
    return [b, d];
  };

  lap('bases');
  // ---- pass 2: real transit from the base nearest each sector start
  const nodeBase = new Map();
  const nb = (n) => { if (!nodeBase.has(n)) nodeBase.set(n, nearest(V[n])); return nodeBase.get(n); };
  const outMin = (n) => m0.toT / 60 + Math.max(0, nb(n)[1] - m0.toD / 1000) / vJ;
  let visits;
  ({ sectors, visits } = walk((n) => takeoffEntry(nb(n)[1]), outMin, (n) => spareCall + outMin(n)));

  const post = [];
  const burnKm0 = m0.burnPerM * 1000;
  sectors.forEach((s, si) => {
    const [b0, d0] = nb(s.n0);
    const cycPre = models[s.start_mode].cycle;
    const preT = s.pre_topoff ? cycPre.total_s / 60 : 0;
    s.base_dep = b0;
    s.t_depart = s.t_start - m0.toT / 60 - Math.max(0, d0 - m0.toD / 1000) / vJ - preT;
    const [b1, d1] = nb(s.n1);
    const back = Math.max(0, d1 - m0.landD / 1000);
    const need = back * burnKm0 + m0.landFuel + m0.reserve;
    let fuel = s.fuel_end, t = s.t_end;
    s.post_refuel = false;
    const ce = models[s.end_mode].cycle;
    if (fuelOn && fuel < need) {
      s.post_refuel = true;
      const kg = m0.usable - (fuel - ce.descent_kg - ce.join_kg) + ce.contact_kg;
      post.push({ sector: si, vec: V[s.n1], t_contact: t + (ce.descent_s + ce.join_s) / 60, dur: ce.contact_s / 60, kg, kind: 'post', glide: ce.descent_km });
      s.post_kg = kg;
      t += ce.total_s / 60;
      s.burned_route += ce.burn_kg;
      fuel = ce.fuel_after_kg;
    }
    s.base_arr = b1;
    s.t_back = t;
    s.t_land = t + back / vJ + m0.landT / 60;
    s.fuel_land = fuelOn ? fuel - back * burnKm0 - m0.landFuel : Infinity;
    s.dist_dep_km = d0; s.dist_arr_km = d1;
    const outBurn = m0.toFuel + Math.max(0, d0 - m0.toD / 1000) * burnKm0;
    s.burned_total = outBurn + s.burned_route + back * burnKm0 + m0.landFuel + (s.pre_topoff ? cycPre.burn_kg : 0);
    s.fuel_loaded = m0.usable;
    s.transfer = 0;
  });
  // homes per sector (for the event log) and delivery (landing) times
  const homesNode = cols.homes;
  sectors.forEach((s) => { let h = 0; for (let i = s.n0; i <= s.n1; i++) h += homesNode[i]; s.homes = h; });

  lap('pass2');
  // ---- tonight's closures: storms (same chances and lengths as the Monte Carlo, own seed) and commander orders.
  // `known` is when the planners learn of it: hours ahead for a forecast storm, on the spot for an order.
  // the odd things that also happen on a random night: a silent jet, a short tanker, a child awake. Own seeds.
  const incidents = !opts.noFailures && on.spares && !!sc.events?.tonight?.incidents?.value, r2 = rng((sc.events?.tonight ? v(sc.events.tonight.seed) : 0) * 3 + 71), r3 = rng((sc.events?.tonight ? v(sc.events.tonight.seed) : 0) * 5 + 97);
  const lost = [], again = [];
  const closures = [], orders = opts.noFailures || !on.spares ? [] : v(sc.orders || { value: [] });
  const TN = sc.events?.tonight;
  // on Christmas the page passes in when real weather is below the limits at each base; those hours replace the random storms
  if (!opts.noFailures && on.spares && on.weather && TN && v(TN.storms) && Array.isArray(TN.actual)) {
    const nA = Math.min(...sectors.map((x) => x.t_depart)), nB = Math.max(...sectors.map((x) => x.t_land));
    for (const c of TN.actual) { const b = bases.find((x) => x.code === c.base); if (b && c.t1 > nA && c.t0 < nB) closures.push({ base: b.id, t0: c.t0, t1: c.t1, known: c.t0 - v(sc.events.storm_forecast_h) * 60, cause: 'storm', why: c.why }); }
  } else if (!opts.noFailures && on.spares && on.weather && TN && v(TN.storms)) {
    const ev = sc.events, r = rng(v(TN.seed)), cl = v(sc.logistics.bases.cold_lat_deg);
    const nA = Math.min(...sectors.map((x) => x.t_depart)), nB = Math.max(...sectors.map((x) => x.t_land));
    for (const b of bases) {
      const cold = b.lat >= cl || b.lat <= -60, hit = r() < v(cold ? ev.storm_close_cold : ev.storm_close_warm);
      const dur = (v(ev.storm_hours_min) + r() * (v(ev.storm_hours_max) - v(ev.storm_hours_min))) * 60, t = nA + r() * (nB - nA);
      if (hit) closures.push({ base: b.id, t0: t, t1: t + dur, known: t - v(ev.storm_forecast_h) * 60, cause: 'storm', cold });
    }
  }
  for (const o of orders) {
    if (o.type !== 'close' && o.type !== 'storm') continue;
    const b = bases.find((x) => x.code === o.base);
    if (b) closures.push({ base: b.id, t0: o.t, t1: o.t + o.hours * 60, known: o.t, cause: o.type === 'storm' ? 'storm' : 'order', order: true });
  }
  // what is known grows with each order: stage 0 has the forecast storms, stage j the first j orders as well. A decision
  // already carried out before an order (a spare gone, a tanker airborne) stands; the rest is decided again from then on.
  const orderT = [...new Set(orders.map((o) => o.t))].sort((a, b) => a - b), stages = [-Infinity, ...orderT];
  const closedBy = (T) => (b, t) => closures.some((c) => c.base === b && t >= c.t0 && t < c.t1 && (!c.order || c.known <= T));
  const closureAt = (b, t) => closures.find((c) => c.base === b && t >= c.t0 && t < c.t1) || null;
  const isClosed = (b, t) => !!closureAt(b, t);
  const nearestOpen = (p, t) => {
    if (!closures.length) return nearest(p);
    let b = -1, d = Infinity;
    baseVec.forEach((q, i) => { if (isClosed(i, t)) return; const x = arcKm(p, q); if (x < d) { d = x; b = i; } });
    return b < 0 ? nearest(p) : [b, d];
  };
  // an aircraft on its way from `from` to a base that will be closed when it lands: it turns for the nearest open base
  // when the closure is known, from wherever it is by then
  const divertLeg = (from, tFrom, base, tLand, landMin, landKm, kmMin) => {
    const c = closureAt(base, tLand); if (!c) return null;
    const td = Math.min(tLand, Math.max(tFrom, c.known)), f = (td - tFrom) / Math.max(1e-9, tLand - tFrom);
    const at = slerp(from, baseVec[base], f), [alt, d] = nearestOpen(at, tLand);
    const ll = toLatLon(at);
    return { t: td, lat: ll[0], lon: ll[1], from_base: base, to: alt, km: d, flown: f * arcKm(from, baseVec[base]), t_land: td + Math.max(0, d - landKm) / kmMin + landMin, cause: c.cause };
  };
  // ---- tanker tracks: weather and airspace
  let req = fuelOn ? requestsOf(sectors, post) : [];
  let { centers, track } = makeTracks(req, radius);
  const corridorShift = [];
  let tracksMoved = 0;
  if (on.airspace && inputs.corridors && centers.length) {
    const need = v(air.corridor_half_width_km) + v(k25.racetrack_length_km) / 2;
    const segs = [];
    for (const c of inputs.corridors.corridors) for (let k = 0; k + 1 < c.points.length; k++) segs.push([unit(...c.points[k]), unit(...c.points[k + 1]), c.name]);
    centers = centers.map((c0, ti) => {
      let c = c0;
      for (let it = 0; it < 6; it++) {
        let dmin = Infinity, sg = null;
        for (const s of segs) { const d = segDistKm(c, s[0], s[1]); if (d < dmin) { dmin = d; sg = s; } }
        if (dmin >= need) break;
        // move perpendicular to the corridor, away from it, by the shortfall (+5 km), as far as members' glide allows
        let n = norm(cross(sg[0], sg[1]));
        if (dot(c, n) < 0) n = [-n[0], -n[1], -n[2]];
        const mem = req.map((r, i) => i).filter((i) => track[i] === ti);
        const want = (need - dmin + 5) / R_KM;
        let lo = 0, hi = 1, best = c;
        for (let k = 0; k < 25; k++) {
          const f = (lo + hi) / 2, q = norm([c[0] + n[0] * want * f, c[1] + n[1] * want * f, c[2] + n[2] * want * f]);
          if (mem.every((i) => arcKm(q, req[i].vec) <= (req[i].glide ?? Infinity))) { lo = f; best = q; } else hi = f;
        }
        if (it === 0) { tracksMoved++; corridorShift.push({ track: ti, corridor: sg[2] }); }
        if (lo < 1e-3) break;
        c = best;
      }
      return c;
    });
  }
  // storms on the map now (live.js): a track inside one moves out by the shortest way, as far as every jet's glide allows
  const wxMoves = [], cells = on.weather && Array.isArray(TN?.storms_now) ? TN.storms_now.map((s) => ({ c: unit(s.lat, s.lon), need: s.km + v(k25.racetrack_length_km) / 2 })) : [];
  if (cells.length) {
    const inside = (q) => cells.find((s) => arcKm(q, s.c) < s.need - 1);
    centers = centers.map((c0, ti) => {
      if (!inside(c0)) return c0;
      const mem = req.filter((_, i) => track[i] === ti), ok = (q) => mem.every((r) => arcKm(q, r.vec) <= (r.glide ?? Infinity));
      const e1 = norm(cross(c0, Math.abs(c0[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), e2 = cross(c0, e1);
      for (let d = 25; d <= 1000; d += 25) for (let k = 0; k < 24; k++) {
        const a = (k * Math.PI) / 12, u = d / R_KM, q = [0, 1, 2].map((i) => c0[i] * Math.cos(u) + Math.sin(u) * (e1[i] * Math.cos(a) + e2[i] * Math.sin(a)));
        if (ok(q) && !inside(q)) { wxMoves.push({ track: ti, km: d, clear: true }); return q; }
      }
      wxMoves.push({ track: ti, km: 0, clear: false }); return c0;
    });
  }
  // tanker reach: a track farther from every base than a tanker can fly out and back in one sortie is pulled towards
  // its nearest base, as far as every member's glide allows
  let tracksPulled = 0;
  {
    const enduranceT = Math.min(v(k25.endurance_h) * 60, on.crew ? dutyMin - preMin - postMin : Infinity);
    // out and back, plus the station lead and one contact; 10% allowance for headwinds at the refuel level
    const reachKm = (0.9 * vT * (enduranceT - v(k25.station_lead_min) - 20)) / 2;
    centers = centers.map((c, ti) => {
      const [b, d] = nearest(c);
      if (d <= reachKm) return c;
      const mem = req.map((r, i) => i).filter((i) => track[i] === ti);
      let lo = 0, hi = Math.min(1, (d - reachKm + 10) / d), best = c;
      for (let it = 0; it < 30; it++) { // largest move toward the base that keeps every member within its glide
        const f = (lo + hi) / 2, q = slerp(c, baseVec[b], f);
        if (mem.every((i) => arcKm(q, req[i].vec) <= (req[i].glide ?? Infinity))) { lo = f; best = q; } else hi = f;
      }
      tracksPulled++;
      return best;
    });
  }
  let tracksNearCorridor = 0;
  if (on.airspace && inputs.corridors) {
    const need = v(air.corridor_half_width_km) + v(k25.racetrack_length_km) / 2 - 1;
    for (const c of centers) {
      let dmin = Infinity;
      for (const cor of inputs.corridors.corridors) for (let k = 0; k + 1 < cor.points.length; k++) dmin = Math.min(dmin, segDistKm(c, unit(...cor.points[k]), unit(...cor.points[k + 1])));
      if (dmin < need) tracksNearCorridor++;
    }
  }
  const trackInfo = centers.map((c, i) => ({ id: i, vec: c, lat: toLatLon(c)[0], lon: toLatLon(c)[1] }));
  if (on.weather && inputs.windAt) {
    const wc = sc.layers.weather;
    trackInfo.forEach((ti) => { ti.storm = false; ti.turbulence = false; ti.maxShear = 0; ti.maxCape = 0; });
    req.forEach((r, i) => {
      const ti = trackInfo[track[i]];
      const sh = inputs.windAt('shear', ti.lat, ti.lon, r.t_contact), cape = inputs.windAt('cape', ti.lat, ti.lon, r.t_contact);
      ti.maxShear = Math.max(ti.maxShear, sh); ti.maxCape = Math.max(ti.maxCape, cape);
      if (sh > v(wc.shear_limit_ms_per_km)) ti.turbulence = true;
      if (cape > v(wc.cape_limit_j_kg)) ti.storm = true;
    });
  }

  // ---- tanker sorties (port of build_fleet.schedule_tankers; tanker transit feels the refuel-level wind)
  const gap = v(sc.refuel.boom_gap_min), lead = v(k25.station_lead_min), idleMax = v(k25.idle_gap_max_h) * 60;
  // a sortie is limited by the tanker's own fuel, and with the crew layer on by the elves' duty day as well
  const endurance = Math.min(v(k25.endurance_h) * 60, on.crew ? dutyMin - preMin - postMin : Infinity), cap110 = v(k25.transferable_fuel_kg);
  const sorties = [], infeasible = [];
  const tankerTransit = (from, to, t) => {
    const d = arcKm(from, to);
    if (!on.weather) return d / vT;
    const mid = norm([from[0] + to[0], from[1] + to[1], from[2] + to[2]]);
    const [la, lo] = toLatLon(mid), th = (bearing(from, to) * Math.PI) / 180;
    const wkm = ((inputs.windAt('ur', la, lo, t) * Math.sin(th) + inputs.windAt('vr', la, lo, t) * Math.cos(th)) * 60) / 1000;
    return d / Math.max(vT * 0.5, vT + wkm);
  };
  trackInfo.forEach((ti) => {
    const contacts = req.map((r, i) => [r, i]).filter(([, i]) => track[i] === ti.id).sort((a, b) => a[0].t_contact - b[0].t_contact);
    const [b, dB] = nearest(ti.vec);
    const tNom = contacts.length ? contacts[0][0].t_contact : 0;
    const tout = tankerTransit(baseVec[b], ti.vec, tNom), tback = tankerTransit(ti.vec, baseVec[b], tNom);
    const stationMax = endurance - tout - tback;
    if (contacts.length && stationMax <= contacts[0][0].dur) infeasible.push(ti.id);
    const tk = [];
    for (const [r] of contacts) {
      let best = null;
      for (const k of tk) {
        if (k.boom_free + gap <= r.t_contact + 1e-9 && k.fuel >= r.kg - 1e-6 && r.t_contact + r.dur <= k.station_end_max + 1e-9
          && r.t_contact - k.last_end <= idleMax) if (!best || k.fuel < best.fuel) best = k;
      }
      if (!best) {
        const arrive = r.t_contact - lead;
        best = { track: ti.id, base: b, arrive, station_end_max: arrive + stationMax, fuel: cap110, boom_free: -1e18, last_end: arrive, contacts: 0, transferred: 0, req: [] };
        tk.push(best);
      }
      best.fuel -= r.kg; best.boom_free = r.t_contact + r.dur; best.last_end = best.boom_free; best.contacts++; best.transferred += r.kg;
      best.req.push(r);
    }
    for (const k of tk) {
      k.depart = k.arrive - tout; k.leave = k.last_end; k.home = k.leave + tback;
      k.hours = (k.home - k.depart) / 60; k.own_burn_kg = k.hours * v(k25.own_burn_kg_h);
      k.id = sorties.length;
      for (const r of k.req) r.sortie = k.id;
      delete k.req;
      sorties.push(k);
    }
    Object.assign(ti, { base: b, transit_min: tout, base_km: dB, contacts: contacts.length, transfer_kg: contacts.reduce((s, [r]) => s + r.kg, 0), sorties: tk.length,
      first: contacts.length ? contacts[0][0].t_contact : null, last: contacts.length ? contacts.at(-1)[0].t_contact + contacts.at(-1)[0].dur : null });
  });
  // closed bases: sorties due to leave one launch from the nearest open base instead; ones due to land there divert
  const tankerEvents = [];
  if (closures.length) sorties.forEach((k) => {
    const c = closureAt(k.base, k.depart), tv = trackInfo[k.track].vec;
    if (c) {
      let pickB = null;
      for (let j = 0; j < stages.length; j++) {
        const shutJ = closedBy(stages[j]), T1 = stages[j + 1] ?? Infinity;
        if (!shutJ(k.base, k.depart)) continue;
        let b = -1, d = Infinity;
        baseVec.forEach((q, i) => { const x = arcKm(tv, q); if (x < d && !shutJ(i, k.depart)) { d = x; b = i; } });
        if (b < 0) continue;
        const out = tankerTransit(baseVec[b], tv, k.arrive);
        pickB = { b, out, dep: Math.max(k.arrive - out, stages[j], Math.min(k.depart, c.known)) };
        if (pickB.dep < T1) break;
      }
      if (!pickB) return;
      const { out, dep } = pickB, late = dep + out - k.arrive;
      k.moved = { from: k.base, cause: c.cause };
      k.base = pickB.b;
      k.depart = dep;
      if (late > 1e-6) { // too far to make the first contacts: those jets cannot wait, so spares take over (below)
        k.arrive += late;
        req.forEach((r) => { if (r.sortie === k.id && r.t_contact < k.arrive) { r.cancelled = true; tankerEvents.push({ sector: r.sector, t: r.t_contact, cause: 'tanker', known: r.t_contact }); } });
        k.leave = Math.max(k.leave, k.arrive);
      }
      k.home = k.leave + tankerTransit(tv, baseVec[k.base], k.leave);
    }
    k.land_base = k.base;
    const dv = divertLeg(tv, k.leave, k.base, k.home, 0, 0, vT);
    if (dv) { k.divert = dv; k.land_base = dv.to; k.home = dv.t_land; }
    k.hours = (k.home - k.depart) / 60; k.own_burn_kg = k.hours * v(k25.own_burn_kg_h);
  });
  // a tanker comes up short: the jets still booked on it go to another tanker within their glide that has the fuel and a
  // free boom; a jet with nowhere to go is out, like one whose tanker is late
  const shortages = [];
  if (incidents && r3() < v(TN.shortage_chance)) {
    const byS = new Map(); for (const r of req) if (r.sortie != null && !r.cancelled) byS.set(r.sortie, [...(byS.get(r.sortie) || []), r]);
    const calm = (k) => !k.moved && !k.divert && !closures.some((c) => c.base === k.base), trk = new Map(req.map((r, i) => [r, i]));
    const pickFrom = sorties.filter((k) => calm(k) && (byS.get(k.id) || []).length).map((k) => [r3(), k]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    for (const k of pickFrom) {
      const cs = byS.get(k.id).slice().sort((a, b) => a.t_contact - b.t_contact), j = Math.floor(r3() * cs.length), end = j ? cs[j - 1].t_contact + cs[j - 1].dur : k.arrive, plan = [], used = new Map();
      for (const r of cs.slice(j)) {
        let best = null;
        for (const q of sorties) {
          if (q === k || q.track === k.track || !calm(q) || r.t_contact < q.arrive || r.t_contact + r.dur > q.station_end_max) continue;
          const km = arcKm(r.vec, trackInfo[q.track].vec); if (km > (r.glide ?? Infinity) || (best && km >= best.km)) continue;
          const more = used.get(q.id) || []; if (q.fuel - more.reduce((a, x) => a + x.kg, 0) < r.kg) continue;
          if ([...(byS.get(q.id) || []), ...more].some((x) => r.t_contact < x.t_contact + x.dur + gap && x.t_contact < r.t_contact + r.dur + gap)) continue;
          best = { q, km };
        }
        if (best) used.set(best.q.id, [...(used.get(best.q.id) || []), r]);
        plan.push({ r, q: best?.q || null });
      }
      if (!plan.some((p) => p.q) || plan.filter((p) => !p.q).length > 1) continue;
      const back = k.home - k.leave, T0 = Math.max(end, cs[j].t_contact - 15);
      for (const { r, q } of plan) {
        k.contacts--; k.transferred -= r.kg; k.fuel += r.kg; trackInfo[k.track].contacts--; trackInfo[k.track].transfer_kg -= r.kg;
        if (!q) { r.cancelled = true; tankerEvents.push({ sector: r.sector, t: r.t_contact, cause: 'tanker', known: T0 }); continue; }
        track[trk.get(r)] = q.track; r.sortie = q.id; q.contacts++; q.transferred += r.kg; q.fuel -= r.kg; trackInfo[q.track].contacts++; trackInfo[q.track].transfer_kg += r.kg;
        const out = r.t_contact + r.dur; if (out > q.leave) { q.home += out - q.leave; q.leave = out; q.hours = (q.home - q.depart) / 60; q.own_burn_kg = q.hours * v(k25.own_burn_kg_h); }
      }
      k.leave = Math.max(end, T0); k.home = k.leave + back; k.hours = (k.home - k.depart) / 60; k.own_burn_kg = k.hours * v(k25.own_burn_kg_h);
      shortages.push({ sortie: k.id, track: k.track, t: T0, moved: plan.filter((p) => p.q).map((p) => ({ sector: p.r.sector, track: p.q.track, t: p.r.t_contact })), lost: plan.filter((p) => !p.q).map((p) => p.r.sector) });
      break;
    }
  }
  // track names: ocean or region + number
  const region = (lat, lon) => {
    if (lat > 66) return 'ARCTIC';
    if (lat < -60) return 'SOUTHERN';
    if (lon >= -70 && lon < 20 && lat < 66) return lat > 0 && lon > -10 && lat > 35 ? 'EUROPE' : (lon > -20 && lat < 35 && lat > -35 && lon > -20 ? 'AFRICA' : 'ATLANTIC');
    if (lon >= 20 && lon < 100) return lat > 30 ? 'ASIA' : (lat > -10 && lon < 50 ? 'AFRICA' : 'INDIAN');
    if (lon >= 100 && lon < 150 && lat > -10) return 'ASIA';
    if (lon >= 110 && lon < 155 && lat <= -10) return 'AUSTRALIA';
    if (lon >= -170 && lon < -50 && lat > 15) return 'AMERICA';
    if (lon >= -90 && lon < -30 && lat <= 15) return 'SOUTHAMERICA';
    return 'PACIFIC';
  };
  const rc = {};
  trackInfo.forEach((t) => { const r = region(t.lat, t.lon); rc[r] = (rc[r] || 0) + 1; t.name = `${r}-${rc[r]}`; });
  const reqDist = req.map((r, i) => arcKm(r.vec, centers[track[i]]));
  const reqOver = req.filter((r, i) => reqDist[i] > (r.glide ?? Infinity) + 1e-6).length;

  // sector transfer totals
  req.forEach((r) => { sectors[r.sector].transfer += r.kg; });

  lap('tankers');
  // jets due to land at a closed base divert; the reserve is there for this, and a jet that would run dry tops up
  // from an alert KC-25 on the way (one more refueling cycle)
  let divertTopups = 0, divertKg = 0;
  const alertSorties = [];
  sectors.forEach((s) => { s.planned = { base_arr: s.base_arr, t_land: s.t_land }; }); // before tonight's surprises
  const plannedVisits = Float64Array.from(visits);
  if (closures.length) sectors.forEach((s) => {
    const dv = divertLeg(V[s.n1], s.t_back, s.base_arr, s.t_land, m0.landT / 60, m0.landD / 1000, vJ);
    if (!dv) return;
    const extra = dv.flown + Math.max(0, dv.km - m0.landD / 1000) - Math.max(0, s.dist_arr_km - m0.landD / 1000);
    s.divert = dv; s.base_arr = dv.to; s.t_land = dv.t_land;
    s.fuel_land -= extra * burnKm0; s.burned_total += extra * burnKm0;
    if (fuelOn && s.fuel_land < 0) {
      divertTopups++; dv.topup = true;
      s.t_land += cyc0.total_s / 60; s.fuel_land += cyc0.transfer_kg - cyc0.burn_kg; s.burned_total += cyc0.burn_kg; divertKg += cyc0.transfer_kg;
      const at = unit(dv.lat, dv.lon), [ab, ad] = nearestOpen(at, dv.t), leg = ad / vT;
      alertSorties.push({ sector: s, base: ab, depart: dv.t, home: dv.t + 2 * leg + cyc0.contact_s / 60, kg: cyc0.transfer_kg, own_burn_kg: ((2 * leg + cyc0.contact_s / 60) / 60) * v(k25.own_burn_kg_h) });
    }
  });
  // ---- fleet assignment
  // repositioning flights; with the crew layer on, none may be longer than one duty day
  const ferryCap = on.crew ? dutyMin - preMin - postMin : Infinity;
  const capped = (m) => (m <= ferryCap ? m : Infinity);
  const jetFerry = (d) => capped((m0.toT + m0.landT) / 60 + Math.max(0, d - (m0.toD + m0.landD) / 1000) / vJ);
  const tankerFerry = (d) => capped(d / vT + 30);
  // de-icing at cold-weather bases adds to the ground time before the next departure (Stage 7)
  const LB = sc.logistics?.bases;
  const coldBase = bases.map((b) => !!LB && (b.lat >= v(LB.cold_lat_deg) || b.lat <= -60));
  const deiceMin = LB ? v(LB.deice_min) : 0;
  const jetTurnAt = (b) => jetTurn + (coldBase[b] ? deiceMin : 0);
  const jetTasks = sectors.map((s) => ({ dep_base: s.base_dep, t_dep: s.t_depart, arr_base: s.base_arr, t_arr: s.t_land, turn: jetTurnAt(s.base_arr) }));
  let J = assignAircraft(jetTasks, baseVec, jetFerry, jetTurn);
  sectors.forEach((s, i) => { s.jet = jetTasks[i].ac; });
  const tkTasks = sorties.map((s) => ({ dep_base: s.base, t_dep: s.depart, arr_base: s.land_base ?? s.base, t_arr: s.home, turn: v(k25.ground_turnaround_min) + (coldBase[s.land_base ?? s.base] ? deiceMin : 0) }));
  const shut = closures.length ? isClosed : null;
  const T = assignAircraft(tkTasks, baseVec, tankerFerry, v(k25.ground_turnaround_min), shut);
  sorties.forEach((s, i) => { s.ac = tkTasks[i].ac; });

  lap('assign');
  // ---- spares and failures (seeded)
  const sp = sc.layers.spares;
  const failures = [], spareFlights = [];
  let failSim = null;
  let missedHomes = 0, spareJets = 0, spareTankers = 0, spareAtOut = bases.map(() => 0), tankerSpareAt = bases.map(() => 0);
  const delivered = Float64Array.from(visits, (t) => t + tf); // when presents land
  if (on.spares) {
    spareJets = Math.ceil(v(sp.spare_share) * J.fleet.length);
    spareTankers = Math.ceil(v(sp.spare_share) * T.fleet.length);
    const rand = rng(v(sp.seed));
    const lam = v(sp.failure_per_flight_hour);
    // spares sit at the bases with the most departures, in proportion
    const deps = bases.map((b) => sectors.filter((s) => s.base_dep === b.id).length);
    const spareAt = bases.map((b, i) => Math.floor((spareJets * deps[i]) / Math.max(1, sectors.length)));
    deps.forEach((d, i) => { if (d > 0 && spareAt[i] === 0) spareAt[i] = 1; }); // a spare wherever jets fly from
    spareJets = Math.max(spareJets, spareAt.reduce((a, b) => a + b, 0));
    let left = spareJets - spareAt.reduce((a, b) => a + b, 0);
    for (const i of deps.map((d, i) => i).sort((a, b) => deps[b] - deps[a])) { if (left <= 0) break; spareAt[i]++; left--; }
    spareAtOut = spareAt.slice();
    // tanker spares sit where the tanker sorties start, in proportion
    {
      const tdeps = bases.map((b) => sorties.filter((x) => x.base === b.id).length), nS = Math.max(1, sorties.length);
      tankerSpareAt = tdeps.map((d) => Math.floor((spareTankers * d) / nS));
      let l2 = spareTankers - tankerSpareAt.reduce((a, b) => a + b, 0);
      for (const i of tdeps.map((d, i) => i).sort((a, b) => tdeps[b] - tdeps[a])) { if (l2 <= 0) break; if (tdeps[i]) { tankerSpareAt[i]++; l2--; } }
    }
    // failure handling, reused by the Monte Carlo (web/js/sim/montecarlo.js) through plan.failures
    failSim = (events, spareCounts, isClosed = () => false, commit = false) => {
      const nearO = commit ? nearestOpen : (p) => nearest(p);
      const spareFree = bases.map(() => []); // times spares become free again at each base
      spareCounts.forEach((n, i) => { for (let q = 0; q < n; q++) spareFree[i].push(-1e18); });
      const outFlights = commit ? spareFlights : [];
      const res = { missed: 0, failures: [], nodeTimes: new Map(), spareFlights: outFlights };
      for (const e of events) {
        const si = e.sector, s = sectors[si], tFail = e.t;
        // position and next undelivered node at the failure time
        let k = s.n0 - 1;
        while (k < s.n1 && visits[k + 1] <= tFail) k++;
        const vecFail = k < s.n0 ? (e.vec || baseVec[s.base_dep]) : V[k];
        const [abortBase] = nearO(vecFail, tFail);
        const dutyCap = on.crew ? dutyMin - preMin - postMin - v(crewC.return_allowance_min) : Infinity;
        const ll = toLatLon(vecFail);
        const fail = { sector: si, jet: s.jet, t: tFail, node: k, lat: ll[0], lon: ll[1], abort_base: abortBase, spares: [], missed_homes: 0, cause: e.cause || 'jet' };
        if (e.eject) fail.eject = true;
        if (e.grounded) { fail.grounded = true; fail.closed_base = s.base_dep; }
        res.failures.push(fail);
        if (commit && e.grounded) s.failed = { t: s.t_depart, node: s.n0, abort_base: s.base_dep, t_land: s.t_depart, grounded: true }; // it never took off
        else if (commit && e.eject) s.failed = { t: tFail, node: Math.max(k, s.n0), abort_base: abortBase, t_land: tFail, ejected: true };
        else if (commit) s.failed = { t: tFail, node: k, abort_base: abortBase, t_land: tFail + m0.landT / 60 + Math.max(0, arcKm(vecFail, baseVec[abortBase]) - m0.landD / 1000) / vJ };
        const takeAt = (target, deadline, shutJ, T0) => {
          let best = null;
          spareFree.forEach((list, b) => list.forEach((free, q) => {
            if (free === Infinity) return;
            const d = arcKm(baseVec[b], target);
            const out = m0.toT / 60 + Math.max(0, d - m0.toD / 1000) / vJ;
            let launch = Math.max(e.earliest ?? tFail + (e.launch ?? v(sp.spare_launch_min)), free);
            if (e.earliest != null) launch = Math.max(launch, e.notBefore - out); // known in advance: leave in time to be there at the start
            launch = Math.max(launch, T0);
            if (shutJ(b, launch)) return;
            const arrive = Math.max(e.notBefore ?? -Infinity, launch + out);
            if (arrive < deadline && (!best || arrive < best.arrive)) best = { b, q, launch, arrive, d };
          }));
          return best;
        };
        const take = (target, deadline) => {
          let best = null;
          if (!commit || !orderT.length) best = takeAt(target, deadline, isClosed, -Infinity);
          else for (let j = 0; j < stages.length; j++) {
            best = takeAt(target, deadline, closedBy(stages[j]), stages[j]);
            if (best && best.launch < (stages[j + 1] ?? Infinity)) break; // gone before the next order came
          }
          if (best) spareFree[best.b][best.q] = Infinity; // busy until it lands (set below)
          return best;
        };
        const N = s.n1 - k; // nodes k+1..n1 still to deliver
        const times = new Float64Array(N + 1).fill(Infinity);
        // one spare flies `order` (consecutive nodes) from `firstVec`, obeying fuel, crew duty and the window
        const fly = (sp1, order, firstVec) => {
          let t = sp1.arrive, fuel = takeoffEntry(sp1.d), refs = 0, prev = firstVec, last = null;
          const tEnd = Math.min(s.window_end, sp1.launch + dutyCap);
          for (const i of order) {
            const geo = arcKm(prev, V[i]), m = models[legMode[Math.min(i, nN - 1)]];
            const dt = (geo * 1000) / m.v / 60, df = m.burn * dt * 60;
            if (fuelOn && fuel - df < m.bingo) { t += m.cycle.total_s / 60; fuel = m.cycle.fuel_after_kg; refs++; }
            if (t + dt > tEnd) break;
            t += dt; if (fuelOn) fuel -= df;
            if (t < times[i - k]) times[i - k] = t;
            prev = V[i]; last = i;
          }
          return { refs, t, last };
        };
        const launchSpare = (target, order, firstVec) => {
          const spr = take(target, s.window_end);
          if (!spr) return null;
          const r1 = fly(spr, order, firstVec);
          if (r1.last === null) { spareFree[spr.b][spr.q] = spr.launch - 1e-9 < tFail + v(sp.spare_launch_min) ? -1e18 : spr.launch; return null; }
          const endNode = Math.min(r1.last, nN - 1);
          const [bl, dl] = nearO(V[endNode], r1.t);
          const tLand = r1.t + m0.landT / 60 + Math.max(0, dl - m0.landD / 1000) / vJ;
          const flight = { id: outFlights.length, sector: si, base: spr.b, land_base: bl, t_launch: spr.launch, t_join: spr.arrive, t_end: r1.t,
            t_land: tLand, from_node: order[0], to_node: r1.last, refuels: r1.refs, reverse: order.length > 1 && order[1] < order[0] };
          outFlights.push(flight);
          fail.spares.push(flight.id);
          // the spare jet can fly again after landing and turnaround, from where it lands
          spareFree[spr.b][spr.q] = Infinity;
          spareFree[bl].push(tLand + jetTurn);
          return flight;
        };
        // first spare: pick up at the failure point and fly on; then cover whatever gaps are left, each gap from
        // whichever end a spare reaches sooner, until every home is covered or no spare can make the window
        const fwdOrder = []; for (let i = k + 1; i <= s.n1; i++) fwdOrder.push(i);
        if (fwdOrder.length) launchSpare(k < s.n0 ? V[s.n0] : vecFail, fwdOrder, k < s.n0 ? V[s.n0] : vecFail);
        for (let tries = 0; tries < 8; tries++) {
          const miss = fwdOrder.filter((i) => !Number.isFinite(times[i - k]));
          if (!miss.length) break;
          let a0 = miss[0], a1 = a0;
          while (miss.includes(a1 + 1)) a1++;
          const run = []; for (let i = a0; i <= a1; i++) run.push(i);
          const f = launchSpare(V[a1], run.slice().reverse(), V[a1]) || launchSpare(V[a0], run, V[a0]);
          if (!f) for (const i of run) times[i - k] = -1; // nothing reaches this gap in time
        }
        fail.behind_min = 0; // how much later than planned the late homes get their presents, at most
        for (const i of fwdOrder) {
          const t = times[i - k];
          if (t > 0 && Number.isFinite(t)) fail.behind_min = Math.max(fail.behind_min, t - visits[i]);
          const ok = t > 0 && Number.isFinite(t);
          if (!ok) { res.missed += homesNode[i]; fail.missed_homes += homesNode[i]; }
          res.nodeTimes.set(i, ok ? t : NaN);
          if (commit) { visits[i] = ok ? t : NaN; delivered[i] = ok ? t + tf : NaN; }
        }
        const A = fail.spares.length ? outFlights[fail.spares[0]] : null;
        fail.spare_delay_min = A ? A.t_join - tFail : null;
      }
      return res;
    };
    if (!opts.noFailures) {
      // time to first failure while delivering, exponential with rate lam per flight hour
      const events = [];
      sectors.forEach((s, si) => {
        const ft = (-Math.log(1 - rand()) / lam) * 60;
        if (ft < s.t_end - s.t_start) events.push({ sector: si, t: s.t_start + ft, known: s.t_start + ft });
      });
      // some failures end with the crew ejecting (own seed, so the failures themselves do not change)
      if (TN && v(TN.ejections)) { const re = rng(v(TN.seed) + 1); for (const e of events) if (re() < v(sc.events.eject_share)) e.eject = true; }
      events.push(...tankerEvents);
      // departures from a closed base: the jet is stuck, a spare from an open base flies the sector
      sectors.forEach((s, si) => {
        const c = closureAt(s.base_dep, s.t_depart);
        if (c) events.push({ sector: si, t: s.t_depart, earliest: c.known, notBefore: s.t_start, known: c.known, cause: c.cause, grounded: true });
      });
      // lost contact: a jet stops reporting. Mostly its radio, and it comes back on the air; sometimes the crew is found down
      if (incidents) {
        const u = sectors.map(() => r2()), go = r2() < v(TN.lost_chance), dur = v(TN.lost_min) + r2() * (v(TN.lost_max) - v(TN.lost_min)), f = r2(), down = r2() < v(TN.lost_down_share), busy = new Set(events.map((e) => e.sector));
        const si = sectors.map((_, i) => i).sort((a, b) => u[a] - u[b]).find((i) => !busy.has(i) && sectors[i].t_end - sectors[i].t_start > dur + 60);
        if (go && si != null) {
          const s = sectors[si], a = s.t_start + 20 + f * (s.t_end - s.t_start - dur - 40); lost.push({ sector: si, t0: a, t1: a + dur, down });
          if (down) events.push({ sector: si, t: a + dur, known: a + dur, eject: true });
        }
      }
      // commander order: a jet in the air is called home and a spare finishes its sector
      for (const o of orders) if (o.type === 'recall' && sectors[o.sector] && o.t < sectors[o.sector].t_end) events.push({ sector: o.sector, t: Math.max(o.t, sectors[o.sector].t_depart), known: o.t, cause: 'order' });
      // one event per sector, the first to happen; answered in the order the planners learn of them
      const first = new Map();
      for (const e of events) { const q = first.get(e.sector); if (!q || e.t < q.t) first.set(e.sector, e); }
      const todo = [...first.values()].sort((a, b) => a.known - b.known || a.sector - b.sector);
      const r0 = failSim(todo, spareAt, isClosed, true);
      failures.push(...r0.failures);
      missedHomes += r0.missed;
      // a child still awake: the point is passed over, and the jet comes back for it after the rest of its sector, if the
      // window, its fuel above the reserve, the crew's day and its base allow
      if (incidents) {
        const order = sectors.map((_, i) => [r2(), r2(), i]).sort((a, b) => a[0] - b[0]);
        for (const [, w, si] of order) {
          if (again.length >= v(TN.awake_per_night)) break;
          const s = sectors[si]; if (s.failed || s.divert || s.post_refuel || lost.some((l) => l.sector === si)) continue;
          const from = s.n1 - Math.floor((s.n1 - s.n0) * 0.6), i = from + Math.floor(w * (s.n1 - from)); if (i >= s.n1 || !(homesNode[i] >= 1 && homesNode[i] <= v(TN.awake_max_homes)) || !Number.isFinite(visits[i])) continue;
          const d1 = arcKm(V[s.n1], V[i]), d2 = arcKm(V[i], baseVec[s.base_arr]), at = s.t_end + d1 / vJ, km = d1 + Math.max(0, d2 - m0.landD / 1000) - Math.max(0, s.dist_arr_km - m0.landD / 1000), land = s.t_land + km / vJ;
          if (at - visits[i] < 15 || at + tf > s.window_end - 5 || (fuelOn && s.fuel_land - km * burnKm0 < m0.reserve) || isClosed(s.base_arr, land) || (on.crew && land - s.t_depart > dutyMin - preMin - postMin)) continue;
          const ll = toLatLon(V[i]); again.push({ sector: si, node: i, t_hold: visits[i], t: at, lat: ll[0], lon: ll[1], homes: homesNode[i] });
          s.again = again.at(-1); s.t_back = at; s.t_land = land; s.dist_arr_km = d2; if (fuelOn) { s.fuel_land -= km * burnKm0; s.burned_total += km * burnKm0; }
          visits[i] = at; delivered[i] = at + tf;
        }
      }
    }
  }

  // a jet that failed is grounded for the rest of the night: re-plan the fleet; the extra jets come from the spares
  let replacementJets = 0;
  const scheduledJets = J.fleet.length;
  const flown = sectors.map((s, i) => i).filter((i) => !sectors[i].failed?.grounded); // sectors whose own jet took off
  if (failures.length || closures.length || again.length) {
    const tasks2 = flown.map((i) => sectors[i]).map((s) => ({ dep_base: s.base_dep, t_dep: s.t_depart, arr_base: s.failed ? s.failed.abort_base : s.base_arr,
      t_arr: s.failed ? s.failed.t_land : s.t_land, turn: s.failed ? 1e12 : jetTurnAt(s.base_arr) }));
    J = assignAircraft(tasks2, baseVec, jetFerry, jetTurn, shut);
    sectors.forEach((s) => { if (s.failed?.grounded) s.jet = null; });
    flown.forEach((i, q) => { sectors[i].jet = tasks2[q].ac; });
    J.fleet.forEach((j) => { j.tasks = j.tasks.map((q) => flown[q]); });
    failures.forEach((f) => { f.jet = sectors[f.sector].jet; });
    replacementJets = Math.max(0, J.fleet.length - scheduledJets);
  }
  lap('spares');
  // ---- crews
  let crew = null;
  {
    const flights = flown.map((i) => sectors[i]).map((s) => ({ t_dep: s.t_depart, t_arr: s.failed ? s.failed.t_land : s.t_land, dep: s.base_dep, arr: s.failed ? s.failed.abort_base : s.base_arr }))
      .concat(J.ferries.map((f) => ({ t_dep: f.t_dep, t_arr: f.t_arr, dep: f.from, arr: f.to })))
      .concat(spareFlights.map((f) => ({ t_dep: f.t_launch, t_arr: f.t_land, dep: f.base, arr: f.land_base })));
    const lim = on.crew ? dutyMin : Infinity;
    // crews may fly a second duty after the minimum rest; C-27 shuttles carry rested crews between bases
    const c27 = sc.support?.c27;
    const rideMin = c27 ? (a, b) => (a === b ? 0 : v(c27.board_min) + (arcKm(baseVec[a], baseVec[b]) / (v(c27.cruise_kmh) / 60))) : null;
    const copt = on.crew ? { restMin: v(crewC.min_rest_h) * 60, rideMin, returnWithinMin: 360 } : {};
    const jc = assignCrews(flights, lim, preMin, postMin, copt);
    const tflights = sorties.map((s) => ({ t_dep: s.depart, t_arr: s.home, dep: s.base, arr: s.land_base ?? s.base }))
      .concat(T.ferries.map((f) => ({ t_dep: f.t_dep, t_arr: f.t_arr, dep: f.from, arr: f.to })));
    const tc = assignCrews(tflights, lim, preMin, postMin, copt);
    const longestFlight = Math.max(0, ...flights.map((f) => f.t_arr - f.t_dep), ...tflights.map((f) => f.t_arr - f.t_dep));
    crew = { jet_crews: jc.crews, tanker_crews: tc.crews, jet_elves: jc.crews * v(crewC.jet_crew), tanker_elves: tc.crews * v(crewC.tanker_crew),
      longest_duty_min: Math.max(jc.longestDutyMin, tc.longestDutyMin), over_limit: on.crew ? jc.overLimit + tc.overLimit : 0,
      longest_flight_min: longestFlight, limited: on.crew, jet_duties: jc.duties, tanker_duties: tc.duties,
      moves: [...jc.moves.map((m) => ({ ...m, seats: v(crewC.jet_crew), kind: 'jet', why: 'swap' })),
        ...tc.moves.map((m) => ({ ...m, seats: v(crewC.tanker_crew), kind: 'tanker', why: 'swap' })),
        ...jc.returns.map((m) => ({ ...m, seats: v(crewC.jet_crew), kind: 'jet', why: 'home' })),
        ...tc.returns.map((m) => ({ ...m, seats: v(crewC.tanker_crew), kind: 'tanker', why: 'home' }))],
      starts: [...jc.starts.map((c) => ({ ...c, seats: v(crewC.jet_crew) })), ...tc.starts.map((c) => ({ ...c, seats: v(crewC.tanker_crew) }))] };
  }

  lap('crews');
  // ---- airspace: separation on the cruise legs, extra levels to clear conflicts
  let separation = null;
  const levelOf = new Int32Array(sectors.length);
  if (on.airspace) {
    const step = v(air.check_step_s) / 60, minKm = v(air.min_horizontal_km);
    const paths = sectors.map((s, si) => ({ si, g: groups[s.group], segs: s.segs.filter((x) => x.k === 'path') }));
    const pos = (p, t) => {
      for (const sg of p.segs) {
        if (t < sg.t0 || t >= sg.t1) continue;
        const xx = sg.x0 + ((t - sg.t0) / (sg.t1 - sg.t0)) * (sg.x1 - sg.x0);
        const cum = p.g.cum;
        let lo = 0, hi = cum.length - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= xx) lo = m; else hi = m; }
        const a = V[p.g.first + lo], b = V[p.g.first + Math.min(hi, cum.length - 1)];
        const f = cum[hi] > cum[lo] ? (xx - cum[lo]) / (cum[hi] - cum[lo]) : 0;
        return [slerp(a, b, f), legMode[p.g.first + lo]];
      }
      return null;
    };
    const tMin = Math.min(...sectors.map((s) => s.t_start)), tMax = Math.max(...sectors.map((s) => s.t_end));
    const pairs = new Map();
    let samples = 0;
    for (let t = tMin; t <= tMax; t += step) {
      const live = [];
      for (const p of paths) { const q = pos(p, t); if (q) live.push([p.si, q[0], q[1]]); }
      samples++;
      for (let a = 0; a < live.length; a++) for (let b = a + 1; b < live.length; b++) {
        if (live[a][2] !== live[b][2]) continue; // different direction level or speed level
        if (arcKm(live[a][1], live[b][1]) < minKm) {
          const key = live[a][0] * 100000 + live[b][0];
          pairs.set(key, (pairs.get(key) || 0) + 1);
        }
      }
    }
    // greedy colouring of the conflict graph with the extra levels
    const adj = sectors.map(() => new Set());
    for (const key of pairs.keys()) { const a = Math.floor(key / 100000), b = key % 100000; adj[a].add(b); adj[b].add(a); }
    const nLev = v(air.extra_levels) + 1;
    const ord = sectors.map((_, i) => i).sort((a, b) => adj[b].size - adj[a].size);
    let unresolved = 0;
    for (const i of ord) {
      const used = new Set([...adj[i]].map((j) => levelOf[j]));
      let L = 0;
      while (used.has(L) && L < nLev) L++;
      if (L >= nLev) { unresolved++; L = 0; }
      levelOf[i] = L;
    }
    let after = 0;
    for (const key of pairs.keys()) { const a = Math.floor(key / 100000), b = key % 100000; if (levelOf[a] === levelOf[b]) after++; }
    separation = { conflict_pairs: pairs.size, after_levels: after, unresolved, samples, levels_used: Math.max(0, ...levelOf) + 1, min_km: minKm };
  }

  lap('separation');
  // ---- reindeer: a ceremonial wander near local midnight, seeded (tracked, not counted)
  let reindeer = null;
  if (on.reindeer) {
    const rd = sc.layers.reindeer, rr = rng(v(rd.seed));
    const ph = [rr(), rr(), rr()].map((x) => x * 2 * Math.PI), A = v(rd.lat_amplitude_deg);
    const tA = Math.min(...info.groups.map((g) => g.start)), tB = Math.max(...info.groups.map((g) => g.end));
    const pts = [];
    for (let t = tA; t <= tB; t += 10) {
      const lon = ((((180 - 0.25 * t) % 360) + 540) % 360) - 180; // longitude where local mean time is midnight
      const u = (t - tA) / 60;
      const lat = A * (0.6 * Math.sin(0.21 * u + ph[0]) + 0.3 * Math.sin(0.53 * u + ph[1]) + 0.1 * Math.sin(1.3 * u + ph[2]));
      pts.push([t, +lat.toFixed(3), +lon.toFixed(3)]);
    }
    let km = 0;
    for (let i = 1; i < pts.length; i++) km += arcKm(unit(pts[i - 1][1], pts[i - 1][2]), unit(pts[i][1], pts[i][2]));
    reindeer = { points: pts, km, mean_kmh: km / ((tB - tA) / 60), team: 9 };
  }

  lap('reindeer');
  // ---- checks and totals
  const homesTotal = Array.prototype.reduce.call(homesNode, (a, b) => a + b, 0);
  let late = 0, deliveredHomes = 0;
  groups.forEach((g, gi) => {
    const G = info.groups[gi];
    for (let i = g.first; i <= g.last; i++) {
      if (Number.isNaN(delivered[i])) continue;
      deliveredHomes += homesNode[i];
      if (delivered[i] < G.start - 1e-6 || delivered[i] > G.end + 1e-6) late++;
    }
  });
  const unvisited = Array.prototype.filter.call(visits, (x) => Number.isNaN(x)).length;
  let minContact = m0.reserve, minLand = Infinity, minDivert = Infinity;
  for (const s of sectors) {
    for (const r of s.refuels) { const md = models[r.mode]; minContact = Math.min(minContact, r.fuelBefore - md.descFuel - md.joinFuel); }
    if (!s.divert) minLand = Math.min(minLand, s.fuel_land); else minDivert = Math.min(minDivert, s.fuel_land);
  }
  const loaded = sectors.reduce((a, s) => a + s.fuel_loaded, 0), transferred = req.reduce((a, r) => a + r.kg, 0) + divertKg;
  const burned = sectors.reduce((a, s) => a + s.burned_total, 0), remaining = sectors.reduce((a, s) => a + s.fuel_land, 0);
  // nothing may take off from or land at a base while it is closed
  const closedUse = () => {
    if (!closures.length) return 0;
    let n = 0;
    const ck = (b, t) => { if (isClosed(b, t)) n++; };
    for (const i of flown) { const s = sectors[i]; ck(s.base_dep, s.t_depart); if (!s.failed) ck(s.base_arr, s.t_land); }
    for (const k of sorties) { ck(k.base, k.depart); ck(k.land_base, k.home); }
    for (const f of [...J.ferries, ...T.ferries]) ck(f.from, f.t_dep);
    for (const f of spareFlights) ck(f.base, f.t_launch);
    return n;
  };
  const glideKm = Math.min(...models.map((m) => m.cycle.descent_km).filter((x) => x > 0), Infinity);
  const checks = {
    visits_outside_window: late, unvisited_nodes: unvisited, missed_homes: missedHomes,
    min_fuel_at_contact_kg: fuelOn ? minContact : null, min_fuel_at_landing_kg: fuelOn ? minLand : null, min_fuel_after_divert_kg: fuelOn && Number.isFinite(minDivert) ? minDivert : null,
    flights_using_closed_base: closedUse(), reserve_kg: m0.reserve,
    fuel_conservation_rel_error: fuelOn ? Math.abs(loaded + transferred - (burned + remaining)) / (loaded + transferred) : 0,
    max_request_to_track_km: reqDist.length ? Math.max(...reqDist) : 0, descent_glide_km: glideKm, requests_beyond_glide: reqOver,
    tanker_min_fuel_left_kg: sorties.length ? Math.min(...sorties.map((s) => s.fuel)) : null,
    tanker_sorties_over_endurance: sorties.filter((s) => s.hours * 60 > endurance + 1e-6).length,
    tracks_out_of_tanker_reach: infeasible,
    boom_rate_ok: models.every((m) => m.cycle.transfer_kg / (m.cycle.contact_s / 60) <= v(sc.refuel.boom_rate_kg_min) + 1e-6),
    crew_over_limit: crew.over_limit, longest_duty_min: crew.longest_duty_min, duty_limit_min: on.crew ? dutyMin : null,
    glide_outside_reach_nodes: sidestepNodes,
    tracks_in_storm: on.weather ? trackInfo.filter((t) => t.storm).length : 0,
    tracks_in_turbulence: on.weather ? trackInfo.filter((t) => t.turbulence).length : 0,
    separation_conflicts_left: separation ? separation.after_levels : 0, tracks_near_corridor: tracksNearCorridor,
    spares_used: replacementJets + spareFlights.length, spares_held: spareJets,
    release_rate_peak_per_s: 0, release_rate_max_per_s: v(sc.layers.present_release.release_rate_max_per_s),
  };
  checks.release_rate_peak_per_s = ratePeak;
  const jetHours = sectors.reduce((a, s) => a + (s.t_land - s.t_depart) / 60, 0);
  const totals = {
    sectors: sectors.length, jets: scheduledJets, jets_scheduled: scheduledJets, jet_spares: spareJets, jets_total: scheduledJets + spareJets,
    replacement_jets: replacementJets, spares_used: replacementJets + spareFlights.length,
    tankers: T.fleet.length, tanker_spares: spareTankers, tankers_total: T.fleet.length + spareTankers,
    tanker_sorties: sorties.length, tracks: centers.length, bases: bases.length,
    refuels: req.length, refuels_on_route: sectors.reduce((a, s) => a + s.refuels.length, 0),
    refuels_pre: req.filter((r) => r.kind === 'pre').length, refuels_post: req.filter((r) => r.kind === 'post').length,
    special_fuel_loaded_kg: loaded, special_fuel_transferred_kg: transferred, special_fuel_burned_kg: burned, special_fuel_remaining_kg: remaining,
    jet_fuel_tankers_kg: sorties.reduce((a, s) => a + s.own_burn_kg, 0),
    jet_hours: jetHours, route_km: sectors.reduce((a, s) => a + s.length_km, 0),
    jet_ferries: J.ferries.length, tanker_ferries: T.ferries.length,
    jet_ferry_fuel_kg: J.ferries.reduce((a, f) => a + m0.toFuel + m0.landFuel + Math.max(0, f.km - (m0.toD + m0.landD) / 1000) * burnKm0, 0),
    tanker_ferry_fuel_kg: T.ferries.reduce((a, f) => a + (f.minutes / 60) * v(k25.own_burn_kg_h), 0),
    homes: homesTotal, homes_delivered: deliveredHomes, missed_homes: missedHomes,
    failures: failures.filter((f) => f.cause === 'jet').length, spare_flights: spareFlights.length,
    closures: closures.length, diversions: sectors.filter((s) => s.divert && !s.failed).length + sorties.filter((k) => k.divert).length, divert_topups: divertTopups, divert_topup_kg: divertKg,
    grounded: sectors.length - flown.length, ejections: failures.filter((f) => f.eject).length,
    jet_crews: crew.jet_crews, tanker_crews: crew.tanker_crews, flight_elves: crew.jet_elves + crew.tanker_elves,
    sidestep_km: sidestepKm, turn_extra_km: turnKm, quiet_km: quietKm, release_dwell_min: dwellMin, wind_minutes_saved: windGain / 60,
    jet_turnaround_min: jetTurn, glider_flight_min: tf,
  };

  // ---- bases summary (also feeds the C-26 sizing)
  const basesOut = bases.map((b) => ({ ...b, departures: sectors.filter((s) => s.base_dep === b.id).length, arrivals: sectors.filter((s) => s.base_arr === b.id).length,
    jets_based: J.fleet.filter((j) => j.home === b.id).length, tankers_based: T.fleet.filter((j) => j.home === b.id).length,
    tanker_sorties: sorties.filter((s) => s.base === b.id).length,
    peak_jets_on_ground: peakOverlap(sectors.filter((s) => s.base_arr === b.id).map((s) => [s.t_land, s.t_land + jetTurn])),
    special_fuel_kg: sectors.filter((s) => s.base_dep === b.id).length * m0.usable + trackInfo.filter((t) => t.base === b.id).reduce((a, t) => a + t.transfer_kg, 0),
    jet_fuel_kg: sorties.filter((s) => s.base === b.id).reduce((a, s) => a + s.own_burn_kg, 0) }));

  // ---- Stage 6: support fleet
  const support = opts.support === false || !sc.support ? null : supportFleet({
    sc, on, bases, baseVec, nearest, basesOut, sectors, visits, plannedVisits, V, tracks: trackInfo, sorties, cands: inputs.cands, crew,
    regionName: (lat, lon) => ({ ARCTIC: 'Arctic', SOUTHERN: 'Southern Ocean', EUROPE: 'Europe', AFRICA: 'Africa', ATLANTIC: 'Atlantic', ASIA: 'Asia', INDIAN: 'Indian Ocean', AUSTRALIA: 'Australia', AMERICA: 'North America', SOUTHAMERICA: 'South America', PACIFIC: 'Pacific' })[region(lat, lon)],
    arcKm, slerp, unit, assignAircraft, assignCrews,
  });
  // ---- rescues: the nearest HH-28 site, or an alert orbit that is up at the time, answers each ejection
  const rescues = [];
  if (support) for (const f of failures) {
    if (!f.eject) continue;
    const H = support.hh28, at = unit(f.lat, f.lon), kmMin = v(sc.support.hh28.cruise_kmh) / 60;
    let best = null;
    [...H.sites, ...H.orbits].forEach((q, i) => {
      const orbit = i >= H.sites.length; if (orbit && (f.t < q.t_on || f.t > q.t_off)) return;
      const km = arcKm(unit(q.lat, q.lon), at), eta = (orbit ? 0 : v(sc.support.hh28.launch_min)) + km / kmMin;
      if (!best || eta < best.eta) best = { hh28: i, orbit, eta, km, lat: q.lat, lon: q.lon };
    });
    if (!best) continue;
    const launch = f.t + (best.orbit ? 0 : v(sc.support.hh28.launch_min)), scene = f.t + best.eta, off = scene + v(TN.pickup_min);
    const [hb, hd] = nearestOpen(at, off);
    rescues.push({ sector: f.sector, t: f.t, at_lat: f.lat, at_lon: f.lon, crew: v(crewC.jet_crew), hh28: best.hh28, orbit: best.orbit, km: best.km, from_lat: best.lat, from_lon: best.lon,
      t_launch: launch, t_scene: scene, t_pickup: off, home_base: hb, t_home: off + hd / kmMin, eta_min: best.eta });
  }
  lap('support');

  // ---- the planned night in compact form, for logistics and the Monte Carlo (web/js/sim/logistics.js)
  const plan = {
    t_base_utc: info.time_base_utc, tf, jet_kmmin: vJ, tanker_kmmin: vT, jet_turn: jetTurn, tanker_turn: v(k25.ground_turnaround_min),
    spare_launch: v(sp.spare_launch_min), usable_kg: m0.usable, reserve_kg: m0.reserve, jet_burn_kg_min: m0.burn * 60,
    toT: m0.toT / 60, landT: m0.landT / 60, cool_min: on.heat ? heat.cooldown_min : 0, service_min: service,
    base_vec: baseVec, spare_at: spareAtOut, tanker_spare_at: tankerSpareAt,
    group_end: info.groups.map((G) => G.end - tf),
    sectors: sectors.map((s) => ({ t_depart: s.t_depart, t_start: s.t_start, t_end: s.t_end, t_land: s.t_land, n0: s.n0, n1: s.n1,
      base_dep: s.base_dep, base_arr: s.base_arr, window_end: s.window_end, group: s.group })),
    requests: req.map((r, i) => ({ sector: r.sector, t: r.t_contact, dur: r.dur, sortie: r.sortie, track: track[i] })),
    sorties: sorties.map((x) => ({ base: x.base, land_base: x.land_base ?? x.base, depart: x.depart, arrive: x.arrive, leave: x.leave, home: x.home, track: x.track, transfer: x.transferred, own_burn: x.own_burn_kg })),
    track_vec: trackInfo.map((t) => t.vec),
    visits: Float64Array.from(visits), homes: homesNode, node_vec: V,
  };
  Object.defineProperty(plan, 'failSim', { value: failSim, enumerable: false }); // a function: kept out of worker messages

  const result = {
    plan,
    layers: on, route_variant: on.present_release && inputs.lanes ? 'lanes' : 'routes',
    perf: m0.summary, cycle: cyc0, models: models.map((m) => m.summary), quiet_mode: quietIdx,
    sr71_burn_kg_h: sr71BurnKgH(sc), tanker_tas_kmh: vT * 60,
    glider: glid, boom, heat, crew, separation, reindeer, turn_check: turnCheck, corridor_shift: corridorShift, tracks_moved: tracksMoved, weather_moves: wxMoves.map((m) => ({ ...m, name: trackInfo[m.track].name, lat: trackInfo[m.track].lat, lon: trackInfo[m.track].lon, first: Math.min(...req.filter((_, i) => track[i] === m.track).map((r) => r.t_contact)) })), tracks_pulled: tracksPulled,
    bases: basesOut, support,
    tracks: trackInfo.map(({ vec, ...t }) => t),
    sectors: sectors.map((s, i) => ({ id: i, jet: s.jet, group: s.group, off: s.off, n0: s.n0, n1: s.n1, base_dep: s.base_dep, base_arr: s.base_arr, window_end: s.window_end, reserve_min: s.reserve_min,
      t_depart: s.t_depart, t_start: s.t_start, t_end: s.t_end, t_back: s.t_back, t_land: s.t_land, length_km: s.length_km, refuels: s.refuels.length,
      pre: s.pre_topoff, post: s.post_refuel, fuel_land: s.fuel_land, transfer: s.transfer, homes: s.homes, x_start: s.x_start, x_end: s.x_end,
      level: levelOf[i], failed: s.failed || null, divert: s.divert || null, segs: s.segs, ...(s.again ? { again: s.again } : {}) })),
    requests: req.map((r, i) => ({ sector: r.sector, track: track[i], t: r.t_contact, dur: r.dur, kg: r.kg, kind: r.kind, sortie: r.sortie,
      off: !!(r.cancelled || (sectors[r.sector].failed && r.t_contact >= sectors[r.sector].failed.t)) })), // off: booked, but the jet or tanker never came
    sorties: sorties.map((s) => ({ id: s.id, ac: s.ac, track: s.track, base: s.base, land_base: s.land_base ?? s.base, moved: s.moved || null, divert: s.divert || null, depart: s.depart, arrive: s.arrive, leave: s.leave, home: s.home, contacts: s.contacts, transferred: s.transferred, hours: s.hours })),
    jets: J.fleet.map((j) => ({ id: j.id, home: j.home, sectors: j.tasks })),
    tankers: T.fleet.map((j) => ({ id: j.id, home: j.home, sorties: j.tasks })),
    jet_ferries: J.ferries, tanker_ferries: T.ferries,
    ...(incidents ? { shortages, again, lost: lost.map((l) => ({ ...l, jet: sectors[l.sector].jet, t1: Math.min(l.t1, sectors[l.sector].failed?.t ?? Infinity) })) } : {}),
    failures, closures, rescues, orders, alert_sorties: alertSorties.map((a) => ({ ...a, sector: sectors.indexOf(a.sector) })), spare_flights: spareFlights.map(({ start_vec, ...f }) => f),
    visit: Float32Array.from(visits), delivered: Float32Array.from(delivered),
    totals, checks, base_objective_hours: pick.cost, time_base_utc: info.time_base_utc,
    seconds: (Date.now() - t0) / 1000, profile_ms: prof,
  };
  // ---- Stage 7: logistics for this night
  if (support && opts.logistics !== false) {
    result.logistics = logistics(result, sc, inputs.cands, inputs.candDeg);
    lap('logistics');
    result.seconds = (Date.now() - t0) / 1000;
  }
  return result;
}

export { LAYERS };

// ---------------------------------------------------------------- fleet breakdown: add layers one at a time
export function withLayers(sc, list) {
  const s = structuredClone(sc);
  for (const L of LAYERS) s.layers[L].enabled.value = list.includes(L);
  return s;
}
const pickTotals = (r) => ({ jets: r.totals.jets, jet_spares: r.totals.jet_spares, jets_total: r.totals.jets_total,
  tankers: r.totals.tankers, tankers_total: r.totals.tankers_total, sectors: r.totals.sectors, refuels: r.totals.refuels,
  jet_hours: r.totals.jet_hours, flight_elves: r.totals.flight_elves, missed_homes: r.totals.missed_homes });
export function fleetBreakdown(sc, inputs, onStep = () => {}) {
  const order = v(sc.layers.order).filter((L) => LAYERS.includes(L));
  const rows = [];
  const none = runNight(withLayers(sc, []), inputs, { support: false });
  rows.push({ step: 'none', name: 'Route, bases, transit, turnaround; unlimited fuel', ...pickTotals(none) });
  onStep(1, order.length + 2);
  const on = [];
  order.forEach((L, i) => {
    on.push(L);
    const r = runNight(withLayers(sc, on), inputs, { support: false });
    rows.push({ step: L, name: `+ ${LAYER_NAMES[L]}`, ...pickTotals(r) });
    onStep(i + 2, order.length + 2);
  });
  // sonic boom, the other option: magic suppression with everything else on
  const alt = withLayers(sc, order);
  alt.layers.sonic_boom.mode.value = v(sc.layers.sonic_boom.mode) === 'slow' ? 'magic' : 'slow';
  const ra = runNight(alt, inputs, { support: false });
  onStep(order.length + 2, order.length + 2);
  for (let i = 1; i < rows.length; i++) {
    rows[i].d_jets = rows[i].jets - rows[i - 1].jets;
    rows[i].d_jets_total = rows[i].jets_total - rows[i - 1].jets_total;
    rows[i].d_tankers = rows[i].tankers_total - rows[i - 1].tankers_total;
  }
  return { rows, boom_alternative: { mode: v(alt.layers.sonic_boom.mode), ...pickTotals(ra) } };
}
