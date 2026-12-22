// Stage 7: things going wrong. Random events on the planned night (E.plan, planned without seeded failures), each
// with a response, then many nights (Monte Carlo) for the chance of a perfect delivery and the spares that reach 99.9%.
//
// Events and responses
//   jet failure (per flight hour)      -> the nearest free spare SR-72S launches and flies the rest of the sector
//     crew ejection (share of those)   -> HH-28 rescue launch from the nearest site or orbit (response time recorded)
//   tanker failure (per flight hour)   -> a spare KC-25 launches; jets wait on their reserve, or abort if the wait is too long
//   base closed by a storm             -> forecast hours ahead: departures move to another base (a spare flies the sector),
//                                         tanker sorties launch from the nearest open base, landings divert
//   network outage in one region       -> tanker joins there take longer (procedural rendezvous)
//   naughty/nice list change           -> absorbed if the jet has not yet passed; otherwise late unless the zone's jets
//                                         are still delivering
// A home is late if its present would land after its local window closes.

const v = (o) => o.value;
const R_KM = 6371.0088;
const arcKm = (p, q) => {
  const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2];
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(dx * dx + dy * dy + dz * dz) / 2));
};
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const expo = (r, rate) => -Math.log(1 - r()) / rate;
function poisson(r, mu) {
  if (mu > 50) return Math.max(0, Math.round(mu + Math.sqrt(mu) * Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r())));
  let k = 0, p = 1; const L = Math.exp(-mu);
  for (;;) { p *= r(); if (p <= L) return k; k++; }
}

// spare counts per base in the plan's proportions, scaled to a total
function scaleSpares(at, total) {
  const n = at.reduce((a, b) => a + b, 0);
  if (!n) return at.map(() => 0);
  const out = at.map((x) => Math.floor((x * total) / n));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = at.map((_, i) => i).sort((a, b) => at[b] - at[a]);
  for (let k = 0; left > 0; k++, left--) out[order[k % order.length]]++;
  return out;
}

// precomputed per-plan helpers
export function prepareMC(E, sc) {
  const P = E.plan, S = E.support;
  const sectors = P.sectors.map((s, i) => ({ ...s, i, reqs: [] }));
  P.requests.forEach((r, k) => { if (sectors[r.sector]) sectors[r.sector].reqs.push(k); });
  const sortieReqs = P.sorties.map(() => []);
  P.requests.forEach((r, k) => { if (r.sortie != null && sortieReqs[r.sortie]) sortieReqs[r.sortie].push(k); });
  const groupLastEnd = new Map();
  for (const s of sectors) groupLastEnd.set(s.group, Math.max(groupLastEnd.get(s.group) ?? -Infinity, s.t_end));
  // homes cumulative for weighted node draws
  const cum = new Float64Array(P.homes.length);
  let acc = 0;
  for (let i = 0; i < P.homes.length; i++) { acc += P.homes[i]; cum[i] = acc; }
  const nodeSector = new Int32Array(P.homes.length).fill(-1);
  for (const s of sectors) for (let i = s.n0; i <= s.n1; i++) nodeSector[i] = s.i;
  const rescue = S ? [...S.hh28.sites.map((x) => [x.lat, x.lon]), ...S.hh28.orbits.map((x) => [x.lat, x.lon])] : [];
  const DEG = Math.PI / 180;
  const rescueVec = rescue.map(([la, lo]) => [Math.cos(la * DEG) * Math.cos(lo * DEG), Math.cos(la * DEG) * Math.sin(lo * DEG), Math.sin(la * DEG)]);
  const LB = sc.logistics.bases;
  const cold = E.bases.map((b) => b.lat >= v(LB.cold_lat_deg) || b.lat <= -60);
  const nightA = Math.min(...sectors.map((s) => s.t_depart)), nightB = Math.max(...sectors.map((s) => s.t_land));
  return { E, P, sc, sectors, sortieReqs, groupLastEnd, cum, homesTotal: acc, nodeSector, rescueVec, cold, nightA, nightB,
    groupOff: E.sectors.map((s) => s.off) };
}

// one night with random events. opts: { spareJets, spareTankers } totals (default: the plan's)
export function oneNight(M, seed, opts = {}) {
  const { P, sc, sectors } = M, ev = sc.events, r = rng(seed);
  const nb = P.base_vec.length, B = M.E.bases;
  const spJ = scaleSpares(P.spare_at, opts.spareJets ?? P.spare_at.reduce((a, b) => a + b, 0));
  const spT = scaleSpares(P.tanker_spare_at, opts.spareTankers ?? P.tanker_spare_at.reduce((a, b) => a + b, 0));
  const freeT = spT.map((n) => new Array(n).fill(-Infinity));
  const vT = P.tanker_kmmin;
  const log = [];
  const delays = new Map(); // sector -> [[t, minutes]]
  const jetEvents = new Map(); // sector -> earliest event that takes its jet out
  const addDelay = (si, t, d) => { if (!delays.has(si)) delays.set(si, []); delays.get(si).push([t, d]); };
  const addJetEvent = (e) => { const o = jetEvents.get(e.sector); if (!o || e.t < o.t) jetEvents.set(e.sector, e); };
  let ejections = 0, worstRescue = 0, diversions = 0, divertNeedTanker = 0, tankerFails = 0, tankerNoSpare = 0;
  const posAt = (s, t) => {
    if (t <= s.t_start) return P.node_vec[s.n0];
    let lo = s.n0, hi = s.n1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P.visits[m] <= t) lo = m; else hi = m; }
    return P.node_vec[lo];
  };

  // ---- storms: forecast closures
  const closed = [];
  for (let b = 0; b < nb; b++) {
    if (r() < v(M.cold[b] ? ev.storm_close_cold : ev.storm_close_warm)) {
      const dur = (v(ev.storm_hours_min) + r() * (v(ev.storm_hours_max) - v(ev.storm_hours_min))) * 60;
      const t0 = M.nightA + r() * (M.nightB - M.nightA);
      closed.push({ b, t0, t1: t0 + dur });
      log.push({ t: t0, kind: 'storm', text: `${B[b].name} closed by ${M.cold[b] ? 'a snowstorm' : 'thunderstorms'} for ${(dur / 60).toFixed(1)} h` });
    }
  }
  const isClosed = (b, t) => { for (const c of closed) if (c.b === b && t >= c.t0 && t < c.t1) return true; return false; };
  for (const c of closed) {
    let moved = 0;
    for (const s of sectors) {
      // departures from the closed base: the jet is stuck, a spare from an open base flies the sector (planned on the forecast)
      if (s.base_dep === c.b && s.t_depart >= c.t0 && s.t_depart < c.t1) {
        addJetEvent({ sector: s.i, t: s.t_depart, launch: 0, notBefore: s.t_start, cause: 'storm' }); moved++;
      }
      // landings divert to the nearest open base; a long divert needs a tanker top-up on the way
      if (s.base_arr === c.b && s.t_land >= c.t0 && s.t_land < c.t1) {
        diversions++;
        let d = Infinity; for (let b = 0; b < nb; b++) if (b !== c.b && !isClosed(b, s.t_land)) d = Math.min(d, arcKm(P.base_vec[b], P.base_vec[c.b]));
        if ((d / P.jet_kmmin) * P.jet_burn_kg_min * 0.5 > P.reserve_kg) divertNeedTanker++;
      }
    }
    if (moved) log.push({ t: c.t0, kind: 'storm', text: `${moved} sectors re-planned to launch spares from other bases` });
    // tanker sorties from the closed base launch from the nearest open base instead
    P.sorties.forEach((so, k) => {
      if (so.base !== c.b || so.depart < c.t0 || so.depart >= c.t1) return;
      let d = Infinity, alt = -1;
      for (let b = 0; b < nb; b++) if (b !== c.b && !isClosed(b, so.depart)) { const x = arcKm(P.base_vec[b], P.track_vec[so.track]); if (x < d) { d = x; alt = b; } }
      // the forecast lets it leave early: late only if the new transit is longer than the slack before its first contact
      const transit0 = so.arrive - so.depart, transit1 = d / vT;
      const lead = v(ev.storm_forecast_h) * 60;
      const late = Math.max(0, transit1 - transit0 - lead);
      for (const q of M.sortieReqs[k]) tankerLate(q, late, 'storm');
      log.push({ t: so.depart, kind: 'storm', text: `Tanker sortie to ${M.E.tracks[so.track]?.name || 'a track'} launches from ${alt >= 0 ? B[alt].name : 'nowhere'} instead` });
    });
  }

  // ---- jet failures (exposure while delivering, as layer 9)
  const lam = v(ev.jet_failure_per_fh) / 60;
  for (const s of sectors) {
    const ft = s.t_start + expo(r, lam);
    if (ft >= s.t_end) continue;
    addJetEvent({ sector: s.i, t: ft, cause: 'jet' });
    if (r() < v(ev.eject_share)) {
      ejections++;
      const at = posAt(s, ft);
      let d = Infinity; for (const q of M.rescueVec) d = Math.min(d, arcKm(q, at));
      const resp = v(sc.support.hh28.launch_min) + (d / v(sc.support.hh28.cruise_kmh)) * 60;
      worstRescue = Math.max(worstRescue, resp);
      log.push({ t: ft, kind: 'eject', text: `Crew ejects on sector ${s.i + 1}; HH-28 on scene in ${(resp / 60).toFixed(1)} h` });
    }
  }

  // ---- tanker failures: a spare KC-25 launches; jets wait on their reserve, or abort if the wait is too long
  const lamT = v(ev.tanker_failure_per_fh) / 60;
  P.sorties.forEach((so, k) => {
    const ft = so.depart + expo(r, lamT);
    if (ft >= so.leave) return;
    tankerFails++;
    let best = null;
    for (let b = 0; b < nb; b++) {
      if (isClosed(b, ft)) continue;
      const d = arcKm(P.base_vec[b], P.track_vec[so.track]);
      freeT[b].forEach((f, q) => { const arr = Math.max(ft + v(ev.tanker_launch_min), f) + d / vT; if (!best || arr < best.arr) best = { b, q, arr }; });
    }
    if (best) freeT[best.b][best.q] = best.arr + (so.leave - so.arrive) + 240; else tankerNoSpare++;
    const arr = best ? best.arr : Infinity;
    let hit = 0;
    for (const q of M.sortieReqs[k]) {
      const rq = P.requests[q];
      if (rq.t + rq.dur < ft) continue;
      hit++; tankerLate(q, Math.max(0, arr - rq.t), 'tanker failure');
    }
    log.push({ t: ft, kind: 'tanker', text: `KC-25 on ${M.E.tracks[so.track]?.name || 'a track'} fails; ${best ? `spare from ${B[best.b].name} on station ${Math.max(0, arr - Math.max(ft, so.arrive)).toFixed(0)} min later` : 'no spare tanker free'}${hit ? `, ${hit} contacts affected` : ''}` });
  });
  function tankerLate(q, wait, why) {
    const rq = P.requests[q];
    if (wait <= 0) return;
    if (wait <= v(ev.jet_max_wait_min)) { addDelay(rq.sector, rq.t, wait); return; }
    addJetEvent({ sector: rq.sector, t: rq.t, cause: why === 'storm' ? 'storm' : 'tanker' }); // cannot wait: aborts, a spare takes over
  }

  // ---- network outages: tanker joins in the region take longer
  const nOut = poisson(r, v(ev.outages_per_night));
  for (let k = 0; k < nOut; k++) {
    const node = pickNode(M, r());
    const t0 = P.visits[node] - 60 + r() * 120;
    const dur = v(ev.outage_min_min) + r() * (v(ev.outage_max_min) - v(ev.outage_min_min));
    const c = P.node_vec[node];
    let hit = 0;
    P.requests.forEach((rq) => {
      if (rq.t < t0 || rq.t > t0 + dur || arcKm(P.track_vec[rq.track], c) > v(ev.outage_radius_km)) return;
      addDelay(rq.sector, rq.t, v(ev.outage_rendezvous_delay_min)); hit++;
    });
    log.push({ t: t0, kind: 'network', text: `Tinsel network down for ${dur.toFixed(0)} min; ${hit} tanker joins done by voice` });
  }

  // ---- spares answer every lost jet, in time order (the engine's own failure response)
  const events = [...jetEvents.values()].sort((a, b) => a.t - b.t);
  const fr = events.length ? P.failSim(events, spJ, isClosed) : { missed: 0, failures: [], nodeTimes: new Map(), spareFlights: [] };
  for (const f of fr.failures) {
    const A = f.spares.length ? fr.spareFlights[f.spares[0]] : null;
    if (f.cause === 'storm' && !A) log.push({ t: f.t, kind: 'storm', text: `No spare free for sector ${f.sector + 1}` });
    else if (f.cause !== 'storm') log.push({ t: f.t, kind: 'jet', text: `${f.cause === 'tanker' ? 'Jet cannot wait for its tanker and aborts' : 'Jet fails'} on sector ${f.sector + 1}; ${A ? `spare from ${B[A.base].name} joins ${(A.t_join - f.t).toFixed(0)} min later${f.spares.length > 1 ? ` (+${f.spares.length - 1} more)` : ''}` : 'no spare can make the window'}${f.missed_homes ? `, ${Math.round(f.missed_homes).toLocaleString('en-US')} homes late` : ''}` });
  }

  // ---- lateness: a home is late if its present lands after its window closes
  let late = 0;
  const lateByOff = new Map();
  const markLate = (i, si, h) => { late += h; const off = M.groupOff[si]; lateByOff.set(off, (lateByOff.get(off) || 0) + h); };
  const touched = new Set([...delays.keys(), ...jetEvents.keys()]);
  for (const si of touched) {
    const s = sectors[si], dl = (delays.get(si) || []).sort((a, b) => a[0] - b[0]);
    let k = 0, D = 0;
    for (let i = s.n0; i <= s.n1; i++) {
      if (fr.nodeTimes.has(i)) {
        // a spare delivers this home: its own times already include its tanker stops
        const t = fr.nodeTimes.get(i);
        if (!(t <= s.window_end + 1e-6)) markLate(i, si, P.homes[i]);
        continue;
      }
      const t = P.visits[i];
      while (k < dl.length && dl[k][0] <= t) D += dl[k++][1];
      if (t + D > s.window_end + 1e-6) markLate(i, si, P.homes[i]);
    }
  }

  // ---- naughty/nice changes: before the jet passes, simply applied; after it passes, a nice child goes on the zone's
  // mop-up run if the change comes before the list closes; after that, it is next year's list
  const nCh = poisson(r, v(ev.naughty_changes_per_home) * M.homesTotal);
  const freeze = v(ev.list_freeze_min);
  let naughtyGot = 0, mopAdds = 0, nextYear = 0;
  const mopZones = new Set();
  for (let k = 0; k < nCh; k++) {
    const node = pickNode(M, r());
    const t = M.nightA + r() * (M.nightB - M.nightA);
    if (t <= P.visits[node]) continue;
    const si = M.nodeSector[node], s = sectors[si];
    if (r() >= 0.5) { naughtyGot++; continue; }
    if (si >= 0 && t < s.window_end - freeze) { mopAdds++; mopZones.add(s.group); } else nextYear++;
  }
  if (nCh) log.push({ t: M.nightA, kind: 'list', text: `${nCh.toLocaleString('en-US')} naughty/nice changes: ${mopAdds} late-added nice children on ${mopZones.size} mop-up runs, ${nextYear} after the list closed, ${naughtyGot} naughty children already had a present` });

  log.sort((a, b) => a.t - b.t);
  return {
    late, perfect: late === 0, lateByOff, jets_lost: events.length, jet_failures: events.filter((e) => e.cause === 'jet').length,
    tanker_failures: tankerFails, tanker_no_spare: tankerNoSpare, spare_flights: fr.spareFlights.length,
    ejections, worst_rescue_min: worstRescue, storms: closed.length, diversions, divert_need_tanker: divertNeedTanker,
    outages: nOut, list_changes: nCh, mopup_adds: mopAdds, mopup_runs: mopZones.size, list_next_year: nextYear,
    naughty_presents: naughtyGot, log,
  };
}
function pickNode(M, u) {
  const x = u * M.homesTotal, c = M.cum;
  let lo = 0, hi = c.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] < x) lo = m + 1; else hi = m; }
  return lo;
}

// Wilson score interval for k successes in n
export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - h) / d, (c + h) / d];
}

// many nights
export function monteCarlo(M, runs, seed, opts = {}, onStep = null) {
  let perfect = 0, lateSum = 0, worst = 0;
  const lateRuns = [];
  const sums = { jets_lost: 0, jet_failures: 0, tanker_failures: 0, tanker_no_spare: 0, spare_flights: 0, ejections: 0, storms: 0, diversions: 0, divert_need_tanker: 0, outages: 0, list_changes: 0, mopup_adds: 0, mopup_runs: 0, list_next_year: 0, naughty_presents: 0 };
  let worstRescue = 0, sample = null, worstRun = null;
  const offMiss = new Map();
  for (let k = 0; k < runs; k++) {
    const n = oneNight(M, seed * 7919 + k, opts);
    if (n.perfect) perfect++;
    lateSum += n.late;
    lateRuns.push(n.late);
    for (const key of Object.keys(sums)) sums[key] += n[key];
    worstRescue = Math.max(worstRescue, n.worst_rescue_min);
    for (const [off, h] of n.lateByOff) offMiss.set(off, (offMiss.get(off) || 0) + 1);
    if (!sample && n.log.length > 3) sample = { run: k, ...n, lateByOff: [...n.lateByOff] };
    if (n.late > worst) { worst = n.late; worstRun = { run: k, ...n, lateByOff: [...n.lateByOff] }; }
    if (onStep && k % 50 === 49) onStep(k + 1, runs);
  }
  lateRuns.sort((a, b) => a - b);
  const mean = Object.fromEntries(Object.entries(sums).map(([k, x]) => [k, x / runs]));
  return {
    runs, perfect, p_perfect: perfect / runs, ci: wilson(perfect, runs),
    late_mean: lateSum / runs, late_p99: lateRuns[Math.floor(0.99 * (runs - 1))], late_max: worst,
    mean, worst_rescue_min: worstRescue, sample, worst: worstRun,
    regions_missed: [...offMiss.entries()].map(([off, n]) => ({ utc_offset: off, runs: n, share: n / runs })).sort((a, b) => b.runs - a.runs),
    hist: histogram(lateRuns),
  };
}
function histogram(xs) {
  const edges = [0, 1, 100, 1e3, 1e4, 1e5, 1e6, Infinity];
  const labels = ['0', '1-99', '100-999', '1k-10k', '10k-100k', '100k-1M', '1M+'];
  return labels.map((l, i) => ({ label: l, n: xs.filter((x) => (i === 0 ? x === 0 : x >= edges[i] && x < edges[i + 1])).length }));
}

// smallest spare fleet that reaches the target chance of a perfect night
export function spareSearch(M, sc, onStep = null) {
  const ev = sc.events, runs = v(ev.spare_search_runs), target = v(ev.target_perfect), seed = v(ev.seed) + 17;
  const jets = M.E.totals.jets_scheduled, tankers = M.E.totals.tankers_scheduled ?? M.E.totals.tankers;
  const shares = [0, 0.05, 0.1, 0.15, 0.2, 0.22, 0.24, 0.26, 0.28, 0.3, 0.35, 0.4];
  const curve = [];
  shares.forEach((s, i) => {
    const o = { spareJets: Math.ceil(s * jets), spareTankers: Math.ceil(s * tankers) };
    const m = monteCarlo(M, runs, seed, o);
    curve.push({ share: s, spare_jets: o.spareJets, spare_tankers: o.spareTankers, p_perfect: m.p_perfect, ci: m.ci, late_mean: m.late_mean });
    if (onStep) onStep(i + 1, shares.length);
  });
  const hit = curve.find((c) => c.p_perfect >= target);
  const hitLo = curve.find((c) => c.ci[0] >= target);
  return { runs, target, curve, needed: hit || null, needed_confident: hitLo || null, best: curve.reduce((a, c) => (c.p_perfect > a.p_perfect ? c : a), curve[0]) };
}
