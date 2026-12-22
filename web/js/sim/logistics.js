// Stage 7: logistics for one simulated night: fuel supply chain (production sites, ships, C-26 legs), fuel stock at
// every base through the night, parking and bays, maintenance and ground crews, spare parts, people, food, power,
// de-icing, rehearsals, the pre-season -> recovery timeline, and the cost (for fun, in cookies).
// Input: an engine result E (with E.plan and E.support), the scenario, and the base-candidate land cells.
// Units: km, minutes, kg (tonnes where named).

const v = (o) => o.value;
const R_KM = 6371.0088;
const DEG = Math.PI / 180;
const unit = (lat, lon) => { const a = lat * DEG, b = lon * DEG; return [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)]; };
const arcKm = (p, q) => {
  const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2];
  const c = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return 2 * R_KM * Math.asin(Math.min(1, c / 2));
};
const sum = (a, f = (x) => x) => a.reduce((s, x) => s + f(x), 0);

// peak count of overlapping [start, end) intervals, and a time series sampled every `step` minutes
export function peak(iv) {
  const ev = [];
  for (const [s, e] of iv) { ev.push([s, 1]); ev.push([e, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let c = 0, p = 0;
  for (const [, d] of ev) { c += d; p = Math.max(p, c); }
  return p;
}
function series(iv, t0, t1, step) {
  const n = Math.max(1, Math.ceil((t1 - t0) / step) + 1), out = new Array(n).fill(0);
  for (const [s, e] of iv) {
    const a = Math.max(0, Math.ceil((s - t0) / step)), b = Math.min(n - 1, Math.floor((e - 1e-9 - t0) / step));
    for (let k = a; k <= b; k++) out[k]++;
  }
  return out;
}

// a step function [[t, value], ...] sampled every `step` minutes
function sampleSteps(pts, t0, t1, step) {
  const n = Math.max(1, Math.ceil((t1 - t0) / step) + 1), out = new Array(n);
  let j = 0, cur = pts.length ? pts[0][1] : 0;
  for (let k = 0; k < n; k++) {
    const t = t0 + k * step;
    while (j < pts.length && pts[j][0] <= t) cur = pts[j++][1];
    out[k] = cur;
  }
  return out;
}

// FIFO queue through a fixed number of bays: returns when each job (arrival, duration) finishes
export function queue(jobs, bays) {
  const free = new Array(Math.max(1, bays)).fill(-Infinity);
  const order = jobs.map((_, i) => i).sort((a, b) => jobs[a].t - jobs[b].t);
  const done = new Array(jobs.length);
  let maxWait = 0, waited = 0;
  for (const i of order) {
    let k = 0; for (let q = 1; q < free.length; q++) if (free[q] < free[k]) k = q;
    const start = Math.max(jobs[i].t, free[k]);
    if (start > jobs[i].t + 1e-9) { waited++; maxWait = Math.max(maxWait, start - jobs[i].t); }
    free[k] = start + jobs[i].dur;
    done[i] = free[k];
  }
  return { done, maxWait, waited };
}

// Poisson quantile: smallest k with P(X <= k) >= p
export function poissonQ(mu, p) {
  if (mu <= 0) return 0;
  let k = 0, term = Math.exp(-mu), cdf = term;
  if (!Number.isFinite(term) || term === 0) return Math.ceil(mu + 3.1 * Math.sqrt(mu)); // normal approx for big mu
  while (cdf < p && k < 1e6) { k++; term *= mu / k; cdf += term; }
  return k;
}

export function logistics(E, sc, cands, candDeg = 0.25) {
  const L = sc.logistics, P = E.plan, S = E.support;
  const t0 = Date.now();
  const B = E.bases, nb = B.length, bv = B.map((b) => unit(b.lat, b.lon));
  const isHQ = (i) => !!B[i].hq;
  const coldLat = v(L.bases.cold_lat_deg);
  const cold = B.map((b) => b.lat >= coldLat || b.lat <= -60);
  const out = { bases: [] };

  // ------------------------------------------------ flights by aircraft, for parking, bays and fuel draws
  const flights = []; // { kind, ac, dep, arr, t_dep, t_arr, special_kg, jet_kg }
  E.sectors.forEach((s) => {
    if (s.failed?.grounded) return; // stuck at a closed base: a spare flies it
    const arr = s.failed ? s.failed.abort_base : s.base_arr, tArr = s.failed ? s.failed.t_land : s.t_land;
    flights.push({ kind: 'sr72s', ac: `J${s.jet}`, dep: s.base_dep, arr, t_dep: s.t_depart, t_arr: tArr, special_kg: P.usable_kg, jet_kg: 0 });
  });
  for (const f of E.jet_ferries) flights.push({ kind: 'sr72s', ac: `J${f.ac}`, dep: f.from, arr: f.to, t_dep: f.t_dep, t_arr: f.t_arr, special_kg: P.usable_kg, jet_kg: 0, ferry: true });
  for (const f of E.spare_flights) flights.push({ kind: 'sr72s', ac: `S${f.id}`, dep: f.base, arr: f.land_base, t_dep: f.t_launch, t_arr: f.t_land, special_kg: P.usable_kg, jet_kg: 0, spare: true });
  E.sorties.forEach((so, i) => {
    const p = P.sorties[i];
    flights.push({ kind: 'kc25', ac: `T${so.ac}`, dep: so.base, arr: so.land_base ?? so.base, t_dep: so.depart, t_arr: so.home, special_kg: p.transfer, jet_kg: p.own_burn, contacts: so.contacts });
  });
  (E.alert_sorties || []).forEach((a, i) => flights.push({ kind: 'kc25', ac: `A${i}`, dep: a.base, arr: a.base, t_dep: a.depart, t_arr: a.home, special_kg: a.kg, jet_kg: a.own_burn_kg, contacts: 1 }));
  const kcBurn = v(sc.tankers.kc25.own_burn_kg_h);
  for (const f of E.tanker_ferries) flights.push({ kind: 'kc25', ac: `T${f.ac}`, dep: f.from, arr: f.to, t_dep: f.t_dep, t_arr: f.t_arr, special_kg: 0, jet_kg: (f.minutes / 60) * kcBurn, ferry: true });
  if (S) {
    const eb = v(sc.support.e25.own_burn_kg_h);
    for (const so of S.e25.sorties) flights.push({ kind: 'e25', ac: `E${so.ac}`, dep: so.dep_base, arr: so.arr_base, t_dep: so.t_dep, t_arr: so.t_arr, special_kg: 0, jet_kg: ((so.t_arr - so.t_dep) / 60) * eb });
    for (const d of S.rq24.paths) flights.push({ kind: 'rq24', ac: `R${d.id}`, dep: d.base, arr: d.land_base, t_dep: d.launch, t_arr: d.land, special_kg: 0, jet_kg: ((d.land - d.launch) / 60) * 300 });
  }
  const byAc = new Map();
  for (const f of flights) { if (!byAc.has(f.ac)) byAc.set(f.ac, []); byAc.get(f.ac).push(f); }
  const tA = Math.min(...flights.map((f) => f.t_dep)) - 60, tB = Math.max(...flights.map((f) => f.t_arr)) + 60;
  const tEnd = tB + 60; // parked-to-the-end intervals run past the last sample

  // ground intervals at each base: before an aircraft's first flight it waits at its departure base; after its last it stays
  const ground = B.map(() => []);
  for (const [, fl] of byAc) {
    fl.sort((a, b) => a.t_dep - b.t_dep);
    ground[fl[0].dep].push([tA, fl[0].t_dep]);
    for (let k = 0; k + 1 < fl.length; k++) ground[fl[k].arr].push([fl[k].t_arr, fl[k + 1].t_dep]);
    ground[fl.at(-1).arr].push([fl.at(-1).t_arr, tEnd]);
  }
  // aircraft that never fly tonight but are parked: spares at their bases, HH-28 at their sites, C-27/C-26 standby at HQ
  P.spare_at.forEach((n, i) => { for (let k = 0; k < n; k++) ground[i].push([tA, tEnd]); });
  (P.tanker_spare_at || []).forEach((n, i) => { for (let k = 0; k < n; k++) ground[i].push([tA, tEnd]); });
  if (S) {
    for (const s of S.hh28.sites) if (s.base != null) for (let k = 0; k < v(sc.support.hh28.per_site); k++) ground[s.base].push([tA, tEnd]);
    for (let k = 0; k < S.c27.aircraft; k++) ground[0].push([tA, tEnd]);
    for (let k = 0; k < S.c26.night_standby; k++) ground[0].push([tA, tEnd]);
  }

  // ------------------------------------------------ bays: SR-72S cool down then service; KC-25 service
  const lim = (i, fob, hq) => (isHQ(i) ? v(hq) : v(fob));
  const deice = v(L.bases.deice_min);
  let depDelayed = 0, maxDepDelay = 0;
  const bayStats = B.map((b, i) => {
    const landJ = flights.filter((f) => f.arr === i && f.kind === 'sr72s');
    const landT = flights.filter((f) => f.arr === i && f.kind === 'kc25');
    const cool = queue(landJ.map((f) => ({ t: f.t_arr, dur: P.cool_min })), lim(i, L.bases.cooldown_bays_fob, L.bases.bays_hq));
    const svcJobs = [...landJ.map((f, k) => ({ t: cool.done[k], dur: P.service_min + (cold[i] ? deice : 0), f })),
      ...landT.map((f) => ({ t: f.t_arr, dur: P.tanker_turn + (cold[i] ? deice : 0), f }))];
    const svc = queue(svcJobs, lim(i, L.bases.service_bays_fob, L.bases.bays_hq));
    // does any aircraft miss its next planned departure because the bays were full?
    svcJobs.forEach((j, k) => {
      const fl = byAc.get(j.f.ac), idx = fl.indexOf(j.f), next = fl[idx + 1];
      if (!next) return;
      const late = svc.done[k] - next.t_dep;
      // without queueing the plan already allowed the turnaround, so only the extra wait counts
      const planned = j.f.t_arr + (j.f.kind === 'sr72s' ? P.cool_min + P.service_min : P.tanker_turn) + (cold[i] ? deice : 0);
      const extra = svc.done[k] - planned;
      if (extra > 1e-6 && late > 1e-6) { depDelayed++; maxDepDelay = Math.max(maxDepDelay, Math.min(extra, late)); }
    });
    return {
      cool_peak: peak(landJ.map((f) => [f.t_arr, f.t_arr + P.cool_min])),
      svc_peak: peak(svcJobs.map((j) => [j.t, j.t + j.dur])),
      cool_bays: lim(i, L.bases.cooldown_bays_fob, L.bases.bays_hq), svc_bays: lim(i, L.bases.service_bays_fob, L.bases.bays_hq),
      max_wait: Math.max(cool.maxWait, svc.maxWait), waited: cool.waited + svc.waited,
      open_bays: series(svcJobs.map((j) => [j.t, j.t + j.dur]), tA, tB, 30).map((n) => lim(i, L.bases.service_bays_fob, L.bases.bays_hq) - n),
      // aircraft in each state, every 30 min (dashboard): SR-72S cooling, any aircraft being serviced, elves at work on them
      cool_series: series(landJ.map((f, k) => [cool.done[k] - P.cool_min, cool.done[k]]), tA, tB, 30),
      svc_series: series(svcJobs.map((j, k) => [svc.done[k] - j.dur, svc.done[k]]), tA, tB, 30),
      crew_series: (() => {
        const tm = v(L.maintenance.service_team), out = new Array(Math.ceil((tB - tA) / 30) + 1).fill(0);
        for (const kind of ['sr72s', 'kc25']) {
          const iv = svcJobs.map((j, k) => [svc.done[k] - j.dur, svc.done[k], j.f.kind]).filter((x) => x[2] === kind);
          series(iv, tA, tB, 30).forEach((n, k) => { out[k] += n * tm[kind]; });
        }
        return out;
      })(),
    };
  });

  // ------------------------------------------------ fuel: draws per base, stock through the night, in-night resupply
  const sup = L.supply, res = v(sup.reserve_share), pay = v(sc.support.c26.payload_kg), vC = v(sc.support.c26.cruise_kmh) / 60;
  // production sites on the coast: coastal = a land cell with a missing neighbour in the candidate grid
  const deg = candDeg;
  const key = (lat, lon) => `${Math.round(lat / deg)}_${Math.round(lon / deg)}`;
  const land = new Set(cands.map((c) => key(c.lat, c.lon)));
  const coastal = cands.filter((c) => {
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!land.has(key(c.lat + a * deg, c.lon + b * deg))) return true;
    return false;
  });
  const coastPick = coastal.filter((_, i) => i % 3 === 0);
  const coastVec = coastPick.map((c) => c.vec || unit(c.lat, c.lon));
  const portOf = bv.map((p) => {
    let bi = -1, bd = Infinity;
    coastVec.forEach((q, k) => { const d = arcKm(p, q); if (d < bd) { bd = d; bi = k; } });
    return { k: bi, km: bd };
  });
  const draws = B.map(() => []);
  for (const f of flights) draws[f.dep].push(f);
  const need = B.map((b, i) => ({ special: sum(draws[i], (f) => f.special_kg), jet: sum(draws[i], (f) => f.jet_kg) }));
  // k-median for production sites over coastal cells, weighted by each base's fuel need (sea distance)
  const kSites = v(sup.production_sites);
  const w = need.map((n) => (n.special + n.jet) / 1000);
  const sites = [];
  {
    const C = coastVec.filter((_, i) => i % 2 === 0);
    const dist = C.map((c) => portOf.map((p) => arcKm(c, coastVec[p.k])));
    const best = new Array(nb).fill(Infinity);
    for (let s = 0; s < kSites; s++) {
      let bi = -1, bc = Infinity;
      for (let c = 0; c < C.length; c++) {
        let cost = 0;
        for (let i = 0; i < nb; i++) cost += w[i] * Math.min(best[i], dist[c][i]);
        if (cost < bc) { bc = cost; bi = c; }
      }
      sites.push(bi);
      for (let i = 0; i < nb; i++) best[i] = Math.min(best[i], dist[bi][i]);
    }
    out.production_sites = sites.map((ci) => {
      const c = coastPick.filter((_, i) => i % 2 === 0)[ci];
      return { lat: c.lat, lon: c.lon, name: c.name, vec: C[ci] };
    });
  }
  const siteOf = B.map((b, i) => {
    let bi = 0, bd = Infinity;
    out.production_sites.forEach((s, k) => { const d = arcKm(s.vec, coastVec[portOf[i].k]); if (d < bd) { bd = d; bi = k; } });
    return { site: bi, sea_km: bd * v(sup.sea_detour) };
  });

  // stock through the night; in-night C-26 deliveries from the port keep each fuel type above the reserve
  const storeMax = (i, type) => (isHQ(i) ? v(sup.storage_hq_max_t) : v(type === 'special' ? sup.storage_special_max_t : sup.storage_jet_max_t)) * 1000;
  const nightC26 = [];
  let belowReserve = 0, overStorage = 0;
  const fuelSeries = [];
  B.forEach((b, i) => {
    const typesOut = {};
    for (const type of ['special', 'jet']) {
      const total = need[i][type];
      const cap = storeMax(i, type);
      const reserveKg = res * Math.min(total, cap);
      let stock = Math.min(cap, total * (1 + res));
      const start = stock;
      const ev = draws[i].map((f) => ({ t: f.t_dep, kg: type === 'special' ? f.special_kg : f.jet_kg })).filter((e) => e.kg > 0).sort((a, b) => a.t - b.t);
      const pts = [[tA, stock]];
      let minStock = stock, deliveries = 0;
      for (const e of ev) {
        while (stock - e.kg < reserveKg - 1e-6 && stock + pay <= cap + 1e-6) {
          // a C-26 load lands just before this draw (planned ahead from the port or HQ)
          const fromKm = isHQ(i) ? siteOf[i].sea_km / v(sup.sea_detour) : Math.max(portOf[i].km, 300);
          nightC26.push({ base: i, type, t_arr: e.t - 30, t_dep: e.t - 30 - fromKm / vC, km: fromKm });
          stock += pay; deliveries++;
          pts.push([e.t - 30, stock]);
        }
        stock -= e.kg;
        pts.push([e.t, stock]);
        minStock = Math.min(minStock, stock);
      }
      if (minStock < reserveKg - 1e-6) belowReserve++;
      if (start > cap + 1e-6) overStorage++;
      typesOut[type] = { need_kg: total, start_kg: start, min_kg: minStock, reserve_kg: reserveKg, cap_kg: cap, deliveries, points: pts };
    }
    fuelSeries.push(typesOut);
  });
  // night C-26 fleet: each delivery is an out-and-back flight from its source
  const turnC = v(sc.support.c26.turnaround_min);
  const c26Night = peak(nightC26.map((d) => [d.t_dep, d.t_arr + d.km / vC + turnC]));

  // pre-season: ships to each base's port, C-26 inland legs, C-26 kit and crews from HQ
  const shipCap = v(sup.ship_capacity_t) * 1000, shipV = v(sup.ship_speed_kmh), portD = v(sup.ship_port_days);
  let shipDays = 0, shipTrips = 0, inlandTrips = 0, inlandHours = 0, inlandFlyH = 0, kitFlyH = 0;
  const shipLegs = [];
  B.forEach((b, i) => {
    const kg = fuelSeries[i].special.start_kg + fuelSeries[i].jet.start_kg;
    const n = Math.ceil(kg / shipCap);
    const days = n * ((2 * siteOf[i].sea_km) / shipV / 24 + 2 * portD);
    shipTrips += n; shipDays += days;
    shipLegs.push({ base: i, trips: n, sea_km: siteOf[i].sea_km, kg, days });
    if (!isHQ(i) && portOf[i].km > v(sup.inland_by_air_km)) {
      const m = Math.ceil(kg / pay);
      inlandTrips += m; inlandHours += (m * ((2 * portOf[i].km) / vC + turnC)) / 60; inlandFlyH += (m * (2 * portOf[i].km) / vC) / 60;
    }
  });
  const ships = Math.ceil(shipDays / v(sup.fuel_window_days));
  // kit and crews from HQ (Stage 6 per-base tonnage minus fuel)
  let kitTrips = 0, kitHours = 0, kitTonnes = 0;
  if (S) for (const pb of S.c26.per_base) {
    const b = B[pb.base];
    if (b.hq) continue;
    const kit = b.jets_based * v(sc.support.c26.kit_per_jet_kg) + b.tankers_based * v(sc.support.c26.kit_per_tanker_kg) + pb.elves * v(sc.support.c26.kg_per_elf);
    const m = Math.ceil(kit / pay);
    kitTrips += m; kitTonnes += kit / 1000; kitHours += (m * ((2 * pb.km) / vC + turnC)) / 60; kitFlyH += (m * (2 * pb.km) / vC) / 60;
  }
  const c26Pre = Math.ceil((inlandHours + kitHours) / (v(sc.support.c26.days) * v(sc.support.c26.hours_per_day)));
  out.supply = {
    production_sites: out.production_sites.map(({ vec, ...s }) => s),
    ships, ship_trips: shipTrips, ship_days: shipDays,
    c26_preseason: c26Pre, c26_night: c26Night, c26_total: Math.max(c26Pre, c26Night + 0),
    inland_trips: inlandTrips, kit_trips: kitTrips, kit_tonnes: kitTonnes,
    night_resupply: nightC26.length, preseason_c26_hours: inlandHours + kitHours, preseason_c26_flight_hours: inlandFlyH + kitFlyH,
    fuel_special_t: sum(need, (n) => n.special) / 1000, fuel_jet_t: sum(need, (n) => n.jet) / 1000,
    c26_jet_fuel_t: ((inlandFlyH + kitFlyH) * v(sc.support.c26.own_burn_kg_h)) / 1000,
  };
  // support aircraft refuel from KC-25s too (E-25 long sorties, far HH-28 orbits): extra tankers at the fleet's
  // average contacts per tanker over the night
  {
    // each support contact gets its own short sortie (average tanker sortie + turnaround); sorties are spread over the
    // night, but each region needs its own tanker, so at least one per support region (E-25 groups + HH-28 orbits)
    const k = S ? S.totals.kc25_contacts : 0;
    const sortieH = sum(E.sorties, (x) => x.hours) / Math.max(1, E.sorties.length);
    const nightH = (tB - tA) / 60;
    const perTanker = nightH / (sortieH + P.tanker_turn / 60);
    out.supply.support_kc25_contacts = k;
    out.supply.support_tankers_min = k ? Math.ceil(k / perTanker) : 0; // if one tanker could reach them all in turn
    out.supply.support_tankers = k; // conservative: the contacts are scattered over the globe, one tanker each
    out.supply.support_sortie_h = sortieH;
  }

  // ------------------------------------------------ maintenance, ground crews, parts
  const M = L.maintenance, mmh = v(M.mmh_per_fh);
  const fh = { sr72s: 0, kc25: 0, e25: 0, rq24: 0, hh28: 0, c27: 0, c26: 0 };
  for (const f of flights) fh[f.kind] += (f.t_arr - f.t_dep) / 60;
  if (S) { fh.hh28 += S.hh28.orbit_sorties * v(sc.support.hh28.orbit_endurance_h); fh.c27 += S.c27.flight_hours; fh.c26 += sum(nightC26, (d) => (2 * d.km) / vC / 60); }
  const shiftH = v(M.shift_h), prod = v(M.productive_share), team = v(M.service_team);
  const mmhByType = {};
  for (const f of flights) mmhByType[f.kind] = (mmhByType[f.kind] || 0) + ((f.t_arr - f.t_dep) / 60) * (mmh[f.kind] || 0);
  const baseMMH = B.map((b, i) => {
    let h = 0;
    for (const f of flights) if (f.arr === i) h += ((f.t_arr - f.t_dep) / 60) * (mmh[f.kind] || 0);
    const turnsJ = flights.filter((f) => f.arr === i && f.kind === 'sr72s').length, turnsT = flights.filter((f) => f.arr === i && f.kind === 'kc25').length;
    h += turnsJ * team.sr72s * (P.service_min / 60) + turnsT * team.kc25 * (P.tanker_turn / 60);
    return h;
  });
  const spanH = (tB - tA) / 60;
  const shiftsInNight = Math.max(1, Math.ceil(spanH / shiftH));
  const groundPerShift = baseMMH.map((h) => Math.ceil(h / (shiftH * prod) / shiftsInNight));
  const groundHead = baseMMH.map((h) => Math.ceil(h / (shiftH * prod) / v(M.shifts_per_elf)));
  // parts
  const landings = { sr72s: flights.filter((f) => f.kind === 'sr72s').length, kc25: flights.filter((f) => f.kind === 'kc25').length };
  const contacts = sum(E.sorties, (s) => s.contacts);
  const parts = v(L.parts).map((pt) => {
    const exposure = pt.per === 'fh' ? fh[pt.type] : pt.per === 'landing' ? (landings[pt.type] || 0) : contacts;
    const mu = exposure * pt.rate;
    return { ...pt, exposure, expected: mu, stock: poissonQ(mu, 0.999) };
  });

  // ------------------------------------------------ people, housing, food, power, de-icing, medical
  const Pp = L.people, crewC = sc.layers.crew;
  const crewStarts = B.map(() => 0);
  for (const c of E.crew.starts || []) crewStarts[c.base] += c.seats;
  const supportAt = B.map(() => 0);
  if (S) {
    for (const so of S.e25.sorties) supportAt[so.dep_base] += S.e25.crew_per_sortie;
    for (const s of S.hh28.sites) if (s.base != null) supportAt[s.base] += 2 * v(sc.support.hh28.per_site) * v(sc.support.hh28.crew);
    supportAt[0] += S.c27.elves + S.rq24.operators;
  }
  const controllers = B.map(() => 2 * v(Pp.controllers_per_base_shift));
  const deiceL = v(L.bases.deice_l);
  const basesOut = B.map((b, i) => {
    const elves0 = groundHead[i] + crewStarts[i] + supportAt[i] + controllers[i];
    const medics = Math.ceil(elves0 * v(Pp.medics_per_elves)) + 1, cooks = Math.ceil(elves0 * v(Pp.cooks_per_elves));
    const elves = elves0 + medics + cooks;
    const parked = peak(ground[i]);
    const kw = elves * v(cold[i] ? Pp.kw_per_elf_cold : Pp.kw_per_elf_warm) + parked * v(cold[i] ? Pp.kw_per_aircraft_cold : Pp.kw_per_aircraft_warm);
    const deps = draws[i];
    const fluid = cold[i] ? sum(deps, (f) => deiceL[f.kind] || 0) : 0;
    const shifts = 2 * v(M.shifts_per_elf);
    return {
      id: i, name: b.name, lat: b.lat, lon: b.lon, cold: cold[i], hq: !!b.hq,
      parking_peak: parked, parking_max: isHQ(i) ? v(L.bases.parking_hq) : v(L.bases.parking_fob),
      parked_series: series(ground[i], tA, tB, 30),
      ...bayStats[i],
      fuel: { special: strip(fuelSeries[i].special), jet: strip(fuelSeries[i].jet) },
      fuel_points: { special: fuelSeries[i].special.points, jet: fuelSeries[i].jet.points },
      special_series: sampleSteps(fuelSeries[i].special.points, tA, tB, 30), jet_series: sampleSteps(fuelSeries[i].jet.points, tA, tB, 30),
      port_km: portOf[i].km, sea_km: siteOf[i].sea_km, production_site: siteOf[i].site,
      mmh: baseMMH[i], ground_per_shift: groundPerShift[i], ground_crew: groundHead[i],
      flight_crew_elves: crewStarts[i], support_elves: supportAt[i], controllers: controllers[i], medics, cooks, elves,
      beds: elves, power_mw: kw / 1000, deice_l: fluid, deice_departures: cold[i] ? deps.length : 0,
      meals: elves * shifts * v(Pp.meals_per_shift) / 2, cookies: elves * shifts * v(Pp.cookies_per_shift) / 2,
      runway_m: isHQ(i) ? v(L.bases.fob_runway_m) + 800 : v(L.bases.fob_runway_m),
    };
  });
  function strip(o) { const { points, ...r } = o; return r; }
  out.bases = basesOut;
  out.series_t0 = tA; out.series_step = 30;

  const flightElves = { sr72s: E.crew.jet_elves, kc25: E.crew.tanker_elves, e25: S ? S.e25.elves : 0, hh28: S ? S.hh28.elves : 0, c27: S ? S.c27.elves : 0,
    c26: (out.supply.c26_total) * 2 * v(Pp.c26_crew), rq24: S ? S.rq24.operators : 0 };
  const groundTotal = sum(groundHead);
  const people = {
    flight_crews: flightElves,
    flight_total: sum(Object.values(flightElves)),
    ground_crews: groundTotal,
    planners: Math.ceil(E.sectors.length * v(Pp.planners_per_sector)) + 10,
    forecasters: v(Pp.forecasters),
    controllers: sum(controllers) + (S ? 0 : 0),
    comms: S ? Math.ceil(S.tinsel.relays * v(Pp.comms_per_relays) * 2) : 0,
    medical: sum(basesOut, (b) => b.medics), cooks: sum(basesOut, (b) => b.cooks),
  };
  people.total = people.flight_total + people.ground_crews + people.planners + people.forecasters + people.controllers + people.comms + people.medical + people.cooks;
  const meals = sum(basesOut, (b) => b.meals), cookies = sum(basesOut, (b) => b.cookies);
  const daysTotal = v(Pp.base_staff_days) + 1 + v(L.recovery.days);
  out.people = people;
  out.services = {
    meals_night: meals, cookies_night: cookies,
    meals_preseason: sum(basesOut, (b) => b.elves) * 3 * v(Pp.base_staff_days),
    reindeer_feed_kg: v(Pp.reindeer) * v(Pp.reindeer_feed_kg_day) * daysTotal,
    power_mw: sum(basesOut, (b) => b.power_mw), beds: sum(basesOut, (b) => b.beds),
    deice_l: sum(basesOut, (b) => b.deice_l), cold_bases: basesOut.filter((b) => b.cold).length,
    deice_departures: sum(basesOut, (b) => b.deice_departures),
  };
  out.runways = Object.entries(v(L.bases.runway_m)).map(([k, m]) => ({ type: k, need_m: m, bases_ok: basesOut.filter((b) => b.runway_m >= m).length, bases: nb }));

  // ------------------------------------------------ maintenance totals, rehearsals, recovery
  const totMMH = sum(Object.entries(fh), ([k, h]) => h * (mmh[k] || 0));
  const Tr = L.training;
  const crewsJT = E.crew.jet_crews + E.crew.tanker_crews;
  const rehearsalFH = v(Tr.rehearsal_nights) * v(Tr.rehearsal_scale) * (fh.sr72s + fh.kc25) + crewsJT * v(Tr.qual_sorties_per_crew) * v(Tr.qual_sortie_h);
  const fuelNight = out.supply.fuel_special_t + out.supply.fuel_jet_t;
  const rehearsalFuel = v(Tr.rehearsal_nights) * v(Tr.rehearsal_scale) * fuelNight + crewsJT * v(Tr.qual_sorties_per_crew) * v(Tr.qual_sortie_h) * 25;
  const insp = v(L.recovery.inspection_mmh);
  const recoveryMMH = E.totals.jets_total * insp.sr72s + E.totals.tankers_total * insp.kc25 + (S ? S.e25.aircraft * insp.e25 : 0);
  out.maintenance = {
    flight_hours: fh, mmh_per_fh: mmh, mmh_total: totMMH, mmh_by_type: mmhByType, parts,
    parts_expected: sum(parts, (p) => p.expected), parts_stocked: sum(parts, (p) => p.stock),
    rehearsal_flight_hours: rehearsalFH, rehearsal_fuel_t: rehearsalFuel, rehearsal_mmh: rehearsalFH * ((mmh.sr72s + mmh.kc25) / 2),
    recovery_mmh: recoveryMMH,
  };

  // ------------------------------------------------ timeline: day -42 (12 Nov) to +7 (31 Dec); day 0 = 24 Dec
  const days = [];
  const preDays = v(sc.support.c26.days);
  for (let d = -preDays; d <= v(L.recovery.days); d++) days.push({ day: d, c26: 0, ships: 0, fuel_t: 0, tinsel: 0, rehearsal: 0, ferries: 0, events: [] });
  const at = (d) => days[d + preDays];
  const spread = (from, to, total, field) => { const n = to - from + 1; for (let d = from; d <= to; d++) at(d)[field] += total / n; };
  // base setup and kit: weeks 1-2; crews deploy days -21..-14 (on the same C-26s); inland fuel follows the ships
  spread(-preDays, -preDays + 13, kitTrips * 0.8, 'c26');
  spread(-21, -14, kitTrips * 0.2, 'c26');
  spread(-35, -6, shipTrips, 'ships');
  spread(-33, -4, inlandTrips, 'c26');
  spread(-35, -6, sum(shipLegs, (s) => s.kg) / 1000, 'fuel_t');
  if (S) spread(-23, -10, S.tinsel.relays + S.tinsel.spares, 'tinsel'); // launched 1-14 December
  for (const d of [-14, -7]) at(d).rehearsal = 1;
  at(0).c26 += nightC26.length;
  spread(1, 3, E.totals.jets_total + E.totals.tankers_total, 'ferries'); // aircraft fly home to HQ
  spread(2, 7, S ? S.tinsel.relays : 0, 'tinsel');
  at(-preDays).events.push('Bases open'); at(-23).events.push('Tinsel launch starts'); at(-14).events.push('Rehearsal 1');
  at(-7).events.push('Rehearsal 2'); at(0).events.push('Christmas Eve'); at(1).events.push('Recovery starts'); at(7).events.push('Tinsel down, all home');
  const busiest = (f) => days.reduce((a, d) => (d[f] > a[f] ? d : a), days[0]);
  out.timeline = { days, busiest_c26: busiest('c26'), busiest_ships: busiest('ships') };

  // ------------------------------------------------ cost, for fun
  const Ck = L.cookies;
  const allFuelT = fuelNight + out.supply.c26_jet_fuel_t + rehearsalFuel + (S ? S.e25.jet_fuel_kg / 1000 : 0);
  const allFH = sum(Object.values(fh)) + rehearsalFH;
  const crewHours = (E.crew.jet_duties * v(crewC.jet_crew) + E.crew.tanker_duties * v(crewC.tanker_crew)) * (v(crewC.duty_limit_h) * 0.8) + groundTotal * shiftH * v(M.shifts_per_elf);
  const partsUsed = sum(parts, (p) => p.expected);
  out.cost = {
    fuel_t: allFuelT, flight_hours: allFH, crew_hours: crewHours, parts_used: partsUsed,
    cookies: allFuelT * v(Ck.per_t_fuel) + allFH * v(Ck.per_flight_h) + crewHours * v(Ck.per_crew_h) + partsUsed * v(Ck.per_part),
  };

  // ------------------------------------------------ checks
  out.checks = {
    fuel_below_reserve: belowReserve, fuel_over_storage: overStorage,
    parking_over: basesOut.filter((b) => b.parking_peak > b.parking_max).map((b) => b.name),
    departures_delayed_by_bays: depDelayed, max_departure_delay_min: maxDepDelay,
    runway_short: out.runways.filter((r) => r.bases_ok < r.bases && r.need_m > 0).map((r) => r.type),
  };
  out.seconds = (Date.now() - t0) / 1000;
  return out;
}
