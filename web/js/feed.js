// Visual pass: call signs, the mission clock, a delivery ledger and the alert feed. Pure functions of the engine
// result (no DOM), so the browser and the tests build exactly the same thing. Every message comes from the
// simulation's own events (sectors, refuel contacts, sorties, failures, spare flights), with its simulation time.

const pad = (n, w) => String(n).padStart(w, '0');
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// ---------------------------------------------------------------- call signs
// engine ids start at 1: jet 1 = SLEIGH 101, tanker 1 = MISTLETOE 01; support lists are 0-based indexes
export const callSign = {
  jet: (id) => `SLEIGH ${100 + id}`,
  spare: (E, i) => `SLEIGH ${100 + E.jets.length + i + 1}`, // spare flights fly spare airframes, numbered after the fleet
  tanker: (id) => `MISTLETOE ${pad(id, 2)}`,
  e25: (ac) => `POLARIS ${ac}`,
  rq24: (i) => `SNOWGLOBE ${pad(i + 1, 2)}`,
  tinsel: (i) => `TINSEL ${pad(i + 1, 3)}`,
  hh28: (i) => `GUARDIAN ${pad(i + 1, 2)}`,
  c26: (i) => `SLEIGHLIFTER ${pad(i + 1, 2)}`,
  c27: (i) => `SUGARPLUM ${pad(i + 1, 2)}`,
  base: (b) => b.code, // NPHQ, FOB-GRL-1, ...
};

// ---------------------------------------------------------------- time
// "24 DEC 08:00Z" for a simulation minute
export function zulu(timeBaseUtc, tMin, { seconds = false } = {}) {
  const d = new Date(Date.parse(timeBaseUtc) + tMin * 60000);
  return `${pad(d.getUTCDate(), 2)} ${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCHours(), 2)}:${pad(d.getUTCMinutes(), 2)}${seconds ? `:${pad(d.getUTCSeconds(), 2)}` : ''}Z`;
}
export const hhmmZ = (timeBaseUtc, tMin) => zulu(timeBaseUtc, tMin).slice(7);
// local clock for a UTC offset in minutes
export function localClock(timeBaseUtc, tMin, offMin) {
  const d = new Date(Date.parse(timeBaseUtc) + (tMin + offMin) * 60000);
  return `${DAYS[d.getUTCDay()]} ${pad(d.getUTCHours(), 2)}:${pad(d.getUTCMinutes(), 2)}`;
}
// the night: first window opening to last window closing, from the time-zone data
// (zones with homes; Baker Island, UTC−12, has none, so its later close is reported separately as end_any)
export function nightSpan(zones) {
  let a = Infinity, b = -Infinity, first = null, last = null, endAny = -Infinity;
  for (let i = 1; i < zones.length; i++) {
    const z = zones[i];
    endAny = Math.max(endAny, z.end);
    if (!(z.homes > 0)) continue;
    if (z.start < a) { a = z.start; first = z; }
    if (z.end > b) { b = z.end; last = z; }
  }
  return { start: a, end: b, first, last, end_any: endAny };
}
// the UTC offset at the centre of the local-midnight band: local time 00:00 now
export function midnightOffset(tMin) {
  // local = utc + off ≡ 0 (mod 1440) -> off = -utc mod 1440, folded into -12..+14 h
  let off = ((-tMin % 1440) + 1440) % 1440;
  if (off > 14 * 60) off -= 1440;
  return off;
}

// ---------------------------------------------------------------- numbers (one rounding everywhere)
export const fmt = {
  int: (x) => Math.round(x).toLocaleString('en-US'),
  t: (kg) => `${(kg / 1000).toFixed(1)} T`,
  km: (km) => `${Math.round(km).toLocaleString('en-US')} KM`,
  pct: (x) => `${(100 * x).toFixed(1)}%`,
  dur: (min) => (min >= 60 ? `${Math.floor(min / 60)} H ${pad(Math.round(min % 60), 2)} MIN` : `${Math.round(min)} MIN`),
  latlon: (lat, lon) => `${Math.abs(Math.round(lat))}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(Math.round(lon))}°${lon >= 0 ? 'E' : 'W'}`,
};

// ---------------------------------------------------------------- the ledger: homes delivered, from the engine's times
// nodeHomes[i] = homes at route node i; E.delivered[i] = when its presents land (NaN = missed)
export function buildLedger(E, nodeHomes) {
  const del = E.delivered, n = nodeHomes.length;
  const order = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(del[i])) order.push(i);
  order.sort((a, b) => del[a] - del[b]);
  const vt = Float64Array.from(order, (i) => del[i]), cum = new Float64Array(order.length);
  let s = 0;
  order.forEach((i, k) => { s += nodeHomes[i]; cum[k] = s; });
  // the engine adds in another order: at the end of the night both must give the same whole number
  const want = (E.totals?.homes ?? NaN) - (E.totals?.missed_homes || 0); if (order.length && Math.abs(want - s) < 1) cum[order.length - 1] = s = want;
  const deliveredBy = (t) => {
    let lo = 0, hi = vt.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (vt[m] <= t) lo = m + 1; else hi = m; }
    return lo ? cum[lo - 1] : 0;
  };
  // per sector: its homes, when its first and last presents land
  const sectors = E.sectors.map((sec) => {
    let homes = 0, missed = 0, first = Infinity, last = -Infinity;
    for (let i = sec.n0; i <= sec.n1; i++) {
      if (Number.isFinite(del[i])) { homes += nodeHomes[i]; first = Math.min(first, del[i]); last = Math.max(last, del[i]); } else missed += nodeHomes[i];
    }
    return { id: sec.id, homes, missed, first, last };
  });
  const sectorDeliveredBy = (k, t) => {
    const sec = E.sectors[k];
    let h = 0;
    for (let i = sec.n0; i <= sec.n1; i++) if (del[i] <= t) h += nodeHomes[i];
    return h;
  };
  return { deliveredBy, sectorDeliveredBy, sectors, total: s, firstNode: order[0], lastNode: order.at(-1), tFirst: vt[0], tLast: vt.at(-1) };
}

// ---------------------------------------------------------------- the alert feed
// level: info (cyan), caution (amber), warning (red: safety problems and missed windows only)
export function buildFeed(E, ledger, { milestones = [100e6, 200e6, 300e6], groupMin = 15, zones = null } = {}) {
  const B = E.bases, T = E.tracks, ev = [];
  const push = (t, level, kind, text, target, extra = {}) => ev.push({ t, level, kind, text, target, ...extra });
  const cover = new Map(E.failures.filter((f) => f.spares.length).map((f) => [f.sector, f.spares.at(-1)]));
  // who finished the sector: its own jet, or the last spare sent when that jet dropped out or never left
  const jetT = (s) => (s.failed && cover.has(s.id) ? { kind: 'spare', id: cover.get(s.id) } : s.jet != null ? { kind: 'jet', id: s.jet } : { kind: 'base', id: s.base_dep });
  E.sectors.forEach((s, k) => {
    if (!s.failed?.grounded) push(s.t_depart, 'info', 'launch', `${callSign.jet(s.jet)} AIRBORNE ${B[s.base_dep].code}, SECTOR ${k + 1}`, jetT(s), { key: `launch:${s.base_dep}`, base: s.base_dep });
    const L = ledger.sectors[k];
    if (L.homes > 0 && Number.isFinite(L.last)) push(L.last, 'info', 'sector', `SECTOR ${k + 1} COMPLETE, ${fmt.int(L.homes)} HOMES`, jetT(s), { homes: L.homes, sector: k });
    if (L.missed > 0) push(s.window_end, 'warning', 'missed', `SECTOR ${k + 1}: ${fmt.int(L.missed)} HOMES MISSED`, jetT(s), { sector: k });
  });
  E.sorties.forEach((so) => {
    if (so.moved) push(so.depart, 'caution', 'moved', `${callSign.tanker(so.ac)} AIRBORNE ${B[so.base].code}, ${B[so.moved.from].code} CLOSED`, { kind: 'tanker', id: so.ac });
    push(so.arrive, 'info', 'station', `${callSign.tanker(so.ac)} ON STATION, TRACK ${T[so.track].name}`, { kind: 'tanker', id: so.ac }, { key: 'station' });
  });
  for (const r of E.requests) {
    const s = E.sectors[r.sector], so = E.sorties[r.sortie];
    if (!s || !so || r.off) continue; // off: the jet or its tanker never got there
    const who = `${callSign.jet(s.jet)} REFUELING WITH ${callSign.tanker(so.ac)}`;
    push(r.t, 'info', 'refuel', who, { kind: 'jet', id: s.jet });
    push(r.t + r.dur, 'info', 'refuel_done', `${callSign.jet(s.jet)} REFUEL COMPLETE, ${fmt.t(r.kg)} TRANSFERRED`, { kind: 'jet', id: s.jet }, { kg: r.kg });
  }
  for (const f of E.failures) {
    const s = E.sectors[f.sector];
    const at = { kind: 'jet', id: f.jet, lat: f.lat, lon: f.lon }, who = callSign.jet(f.jet), x = { sector: f.sector };
    if (f.eject) {
      const r = (E.rescues || []).find((q) => q.sector === f.sector);
      push(f.t, 'warning', 'eject', `${who}: CREW EJECTION ${fmt.latlon(f.lat, f.lon)}${r ? `. ${callSign.hh28(r.hh28)} ${r.orbit ? 'DIVERTED' : 'CALLED'}, ETA ${fmt.dur(r.eta_min)}` : ''}`, at, x);
    } else if (f.grounded) {
      push(f.t, 'caution', 'grounded', `SECTOR ${f.sector + 1} JET HELD AT ${B[f.closed_base].code}: BASE CLOSED`, { kind: 'base', id: f.closed_base }, { ...x, key: `grounded:${f.closed_base}`, base: f.closed_base });
    } else {
      push(f.t, 'caution', f.cause === 'jet' ? 'fault' : 'abort', `${who} ${{ jet: 'ENGINE FAULT', tanker: 'TANKER LATE', order: 'RECALLED BY ORDER' }[f.cause] || 'ABORT'}, RTB ${B[f.abort_base].code}`, at, x);
    }
    const sp = f.spares.length ? E.spare_flights[f.spares[0]] : null;
    if (sp && f.behind_min >= 1) push(sp.t_join, 'caution', 'behind', `SECTOR ${f.sector + 1} BEHIND SCHEDULE, ${fmt.dur(f.behind_min)}`, { kind: 'spare', id: sp.id }, x);
    void s;
  }
  for (const l of E.lost || []) {
    const tg = { kind: 'jet', id: l.jet }, who = callSign.jet(l.jet), x = { sector: l.sector };
    push(l.t0, 'caution', 'lost', `NO CONTACT ${who}, SECTOR ${l.sector + 1}. SEARCHING`, tg, x);
    if (!l.down) push(l.t1, 'info', 'found', `${who} BACK ON THE AIR, RADIO FAULT`, tg, x);
  }
  for (const h of E.shortages || []) {
    const so = E.sorties[h.sortie], to = [...new Set(h.moved.map((m) => T[m.track].name))];
    push(h.t, 'caution', 'short', `${callSign.tanker(so.ac)} SHORT OF FUEL, TRACK ${T[h.track].name}. ${h.moved.length} JET${h.moved.length > 1 ? 'S' : ''} TO ${to.join(', ')}`, { kind: 'tanker', id: so.ac });
  }
  for (const a of E.again || []) {
    const tg = { kind: 'node', id: a.node }, x = { sector: a.sector }; push(a.t_hold, 'info', 'hold', `SECTOR ${a.sector + 1} HOLD ${fmt.latlon(a.lat, a.lon)}: CHILD AWAKE`, tg, x);
    push(a.t, 'info', 'released', `SECTOR ${a.sector + 1} HOLD CLEARED, ${fmt.int(a.homes)} HOMES DELIVERED`, tg, x);
  }
  for (const c of E.closures || []) {
    const n = E.sectors.filter((s) => s.divert && !s.failed && s.divert.from_base === c.base).length + E.sorties.filter((k) => k.divert?.from_base === c.base).length;
    const tg = { kind: 'base', id: c.base };
    if (c.cause === 'storm' && !c.order) push(c.known, 'info', 'forecast', `${c.why || 'STORM'} FORECAST FOR ${B[c.base].code} AT ${hhmmZ(E.time_base_utc, c.t0)}`, tg);
    push(c.t0, 'caution', 'closed', `${B[c.base].code} CLOSED: ${c.why || (c.cause === 'storm' ? 'STORM' : 'BY ORDER')}.${n ? ` ${n} DIVERTING` : ` REOPENS ${hhmmZ(E.time_base_utc, c.t1)}`}`, tg, { diverting: n });
    push(c.t1, 'info', 'reopened', `${B[c.base].code} REOPENED`, tg);
  }
  for (const m of E.weather_moves || []) push(m.first - 60, m.clear ? 'info' : 'caution', 'wxmove', m.clear ? `TRACK ${m.name} MOVED ${m.km} KM, STORM` : `TRACK ${m.name} IN STORM, CANNOT MOVE`, { kind: 'point', lat: m.lat, lon: m.lon });
  for (const a of E.alert_sorties || []) push(a.depart, 'caution', 'alert', `ALERT KC-25 AIRBORNE ${B[a.base].code} FOR ${callSign.jet(E.sectors[a.sector].jet)}, ${fmt.t(a.kg)}`, jetT(E.sectors[a.sector]));
  for (const r of E.rescues || []) {
    const tg = { kind: 'point', lat: r.at_lat, lon: r.at_lon };
    push(r.t_launch, 'caution', 'rescue', `${callSign.hh28(r.hh28)} ${r.orbit ? 'OFF ORBIT' : 'LAUNCHED'}, ${fmt.km(r.km)} TO GO`, tg);
    push(r.t_scene, 'caution', 'scene', `${callSign.hh28(r.hh28)} ON SCENE`, tg);
    push(r.t_pickup, 'info', 'rescued', `${callSign.hh28(r.hh28)}: ${r.crew} CREW ABOARD, RTB ${B[r.home_base].code}`, tg);
  }
  E.spare_flights.forEach((f, i) => {
    push(f.t_launch, 'caution', 'spare', `${callSign.spare(E, i)} (SPARE) AIRBORNE, SECTOR ${f.sector + 1}`, { kind: 'spare', id: i }, { key: `spare:${f.base}` });
  });
  if (Number.isFinite(ledger.tFirst)) {
    let firstZone = '';
    if (zones) { const z = zones.reduce((a, w) => (w.homes > 0 && w.start < a.start ? w : a), { start: Infinity }); firstZone = z.tzid ? ` (${z.tzid.split('/').pop().replace(/_/g, ' ').toUpperCase()}, UTC${z.off_start >= 0 ? '+' : '−'}${Math.abs(z.off_start / 60)})` : ''; }
    push(ledger.tFirst, 'info', 'first', `FIRST PRESENT DELIVERED${firstZone}`, { kind: 'node', id: ledger.firstNode });
    push(ledger.tLast, 'info', 'last', `LAST PRESENT DELIVERED, ${fmt.int(ledger.total)} HOMES`, { kind: 'node', id: ledger.lastNode });
  }
  // milestones from the ledger: find the time the counter passes each one (bisection on the step function)
  for (const m of milestones) {
    if (ledger.total < m) continue;
    let lo = ledger.tFirst, hi = ledger.tLast;
    for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (ledger.deliveredBy(mid) >= m) hi = mid; else lo = mid; }
    push(hi, 'info', 'milestone', `MILESTONE: ${fmt.int(m)} HOMES DELIVERED`, null, { milestone: m });
  }
  ev.sort((a, b) => a.t - b.t || (a.kind < b.kind ? -1 : 1));
  return groupFeed(ev, groupMin, E);
}

// group runs of the same event (launches from one base, tankers coming on station, spares from one base) within
// `groupMin` minutes of the first, when there are 3 or more
export function groupFeed(ev, groupMin, E) {
  const out = [], open = new Map();
  for (const e of ev) {
    if (!e.key) { out.push(e); continue; }
    const g = open.get(e.key);
    if (g && e.t - g.t <= groupMin) { g.items.push(e); continue; }
    const ng = { ...e, items: [e] };
    open.set(e.key, ng);
    out.push(ng);
  }
  return out.map((g) => {
    if (!g.items || g.items.length < 3) return g.items ? g.items : [g];
    const a = g.items[0], z = g.items.at(-1), span = `(${hhmmZ(E.time_base_utc, a.t)}–${hhmmZ(E.time_base_utc, z.t)})`;
    const text = a.kind === 'launch' ? `${g.items.length} AIRCRAFT LAUNCHED FROM ${E.bases[a.base].code} ${span}`
      : a.kind === 'station' ? `${g.items.length} TANKERS ON STATION ${span}`
      : a.kind === 'grounded' ? `${g.items.length} JETS HELD AT ${E.bases[a.base].code}: BASE CLOSED ${span}`
      : `${g.items.length} SPARES LAUNCHED ${span}`;
    return [{ t: a.t, level: a.level, kind: a.kind, text, target: a.kind === 'launch' || a.kind === 'grounded' ? { kind: 'base', id: a.base } : a.target, count: g.items.length, members: g.items }];
  }).flat().sort((a, b) => a.t - b.t);
}
