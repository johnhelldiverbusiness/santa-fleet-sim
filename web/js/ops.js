// The War Room board, message traffic and launch authorization, as text. Pure functions of the engine's night (no DOM),
// so the tests read exactly what the screens show. Nothing here invents an event: each line comes from the simulation.
import { lastDown } from './desk.js';
import { callSign, fmt, hhmmZ } from './feed.js';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const p2 = (n) => String(n).padStart(2, '0');
export const WIDTH = 69; // characters on a teletype line

// military date-time group: 242100Z DEC 26
export function dtg(base, t) {
  const d = new Date(Date.parse(base) + t * 60000);
  return `${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}Z ${MONTHS[d.getUTCMonth()]} ${p2(d.getUTCFullYear() % 100)}`;
}
const place = (lat, lon) => fmt.latlon(lat, lon).replace(/°/g, '');
const spareJoin = (E, f) => (f.spares.length ? E.spare_flights[f.spares[0]].t_join : Infinity);

// ---------------------------------------------------------------- LERTCON: 5 is a normal night, 1 is homes missed
export function lertcon(E, t) {
  const code = (i) => E.bases[i].code, of = (level, why) => ({ level, why });
  const missed = E.failures.filter((f) => f.missed_homes > 0 && E.sectors[f.sector].window_end <= t).reduce((a, f) => a + f.missed_homes, 0);
  if (missed > 0) return of(1, `${fmt.int(missed)} HOMES MISSED`);
  const down = (E.rescues || []).find((r) => t >= r.t && t < r.t_pickup);
  if (down) return of(2, `CREW DOWN ${place(down.at_lat, down.at_lon)}`);
  const shut = [...new Set((E.closures || []).filter((c) => t >= c.t0 && t < c.t1).map((c) => code(c.base)))];
  if (shut.length) return of(3, `${shut[0]} CLOSED${shut.length > 1 ? ` +${shut.length - 1}` : ''}`);
  const open = E.failures.filter((f) => t >= f.t && t < spareJoin(E, f) && t < E.sectors[f.sector].window_end);
  if (open.length) return of(3, `SECTOR ${open[0].sector + 1} WITHOUT A JET`);
  const mute = (E.lost || []).find((l) => t >= l.t0 && t < l.t1); if (mute) return of(3, `LOST: ${callSign.jet(mute.jet)}`);
  const fc = (E.closures || []).find((c) => t >= c.known && t < c.t0);
  if (fc) return of(4, `STORM FORECAST ${code(fc.base)}`);
  return of(5, 'NORMAL');
}

// ---------------------------------------------------------------- the board's figures
// now: { jets, tankers, station, delivered } counted on the map at time t
export function boardLines(E, t, now, cols = 74) {
  const L = E.logistics, k = L ? Math.max(0, Math.min(L.bases[0].special_series.length - 1, Math.floor((t - L.series_t0) / L.series_step))) : -1;
  const row = (a, b, c, d) => `${a.padEnd(17)}${String(b).padStart(12)}  ${c.padEnd(cols < 54 ? 13 : 16)}${d.padStart(7)}`.slice(0, cols);
  const kt = (kg) => `${fmt.int(kg / 1000)} T`, z = (m) => hhmmZ(E.time_base_utc, m), T = E.totals;
  const out = [row('', 'NOW', 'TOTAL', 'AS OF'),
    row('JETS AIRBORNE', now.jets, `${T.jets_scheduled} + ${T.jet_spares} SP`, z(t)),
    row('TANKERS AIRBORNE', now.tankers, `${now.station} ON STATION`, z(t))];
  if (k >= 0) {
    const sum = (f) => L.bases.reduce((a, b) => a + f(b), 0);
    out.push(row('FUEL AT BASES', kt(sum((b) => b.special_series[k] + b.jet_series[k])), 'ALL TYPES', z(L.series_t0 + k * L.series_step)));
  }
  out.push(row('HOMES DELIVERED', fmt.int(now.delivered), fmt.pct(now.delivered / T.homes), z(t)));
  // weather and rescue: only what is known at time t
  for (const r of E.rescues || []) if (t >= r.t && t < r.t_home) out.push(`${callSign.hh28(r.hh28)} ${t < r.t_scene ? `ON SCENE ${z(r.t_scene)}` : t < r.t_pickup ? `CREW ABOARD ${z(r.t_pickup)}` : `LANDING ${E.bases[r.home_base].code} ${z(r.t_home)}`}`);
  for (const c of [...(E.closures || [])].sort((a, b) => a.t0 - b.t0)) if (t >= Math.min(c.known, c.t0) && t < c.t1) out.push(`${E.bases[c.base].code.padEnd(10)} ${(t >= c.t0 ? 'CLOSED' : c.cause === 'storm' ? 'STORM FORECAST' : 'TO CLOSE').padEnd(15)}${z(c.t0)} TO ${z(c.t1)}`);
  return out.map((l) => l.slice(0, cols));
}
// one line per base, trouble first: { code, st: OPN|FCS|CLS, text }
export function baseLines(E, t) {
  const L = E.logistics;
  const rows = E.bases.map((b, i) => {
    const c = (E.closures || []).filter((x) => x.base === i && t < x.t1 && t >= Math.min(x.known, x.t0)).sort((x, y) => x.t0 - y.t0)[0];
    const st = !c ? 'OPN' : t >= c.t0 ? 'CLS' : 'FCS', l = L?.bases[i];
    const k = l ? Math.max(0, Math.min(l.special_series.length - 1, Math.floor((t - L.series_t0) / L.series_step))) : 0;
    const fuel = l?.fuel.special.start_kg > 0 ? `${Math.min(999, Math.round((100 * l.special_series[k]) / l.fuel.special.start_kg))}%` : '-';
    return { i, code: b.code, st, text: `${b.code.padEnd(10)} ${st} ${fuel.padStart(4)} ${String(l ? l.parked_series[k] : '-').padStart(4)}` };
  });
  const rank = { CLS: 0, FCS: 1, OPN: 2 };
  return rows.sort((a, b) => rank[a.st] - rank[b.st] || a.i - b.i);
}

// ---------------------------------------------------------------- message traffic
// prec: O immediate, P priority, R routine. ack: someone has to acknowledge it; alert: it also flashes on the board.
export function buildTraffic(E, { orders = [], results = new Map(), authorized = null } = {}) {
  const B = E.bases, base = E.time_base_utc, D = (t) => dtg(base, t), out = [];
  const add = (t, prec, from, to, subj, paras, x = {}) => out.push({ t, prec, from, to, subj, paras: paras.filter(Boolean), key: `${subj}|${from}|${Math.round(t)}`, ...x });
  const HQ = 'NORAD CMOC', hqTo = () => HQ;
  if (authorized != null) add(authorized, 'O', HQ, 'ALCON', 'LAUNCH AUTHORIZATION', [`EXECUTE. ${E.sectors.length} SECTORS, ${E.totals.jets_scheduled} JETS.`]);
  for (const c of E.closures || []) {
    const code = B[c.base].code, held = E.failures.filter((f) => f.grounded && f.closed_base === c.base && f.t >= c.t0 - 720 && f.t <= c.t1).length;
    const div = E.sectors.filter((s) => s.divert && !s.failed && s.divert.from_base === c.base).length + E.sorties.filter((k) => k.divert?.from_base === c.base).length;
    const moved = E.sorties.filter((s) => s.moved?.from === c.base).length;
    if (c.cause === 'storm' && !c.order) add(c.known, 'P', HQ, code, c.why ? 'WEATHER FORECAST' : 'STORM FORECAST', [`${c.why || 'STORM'} ${D(c.t0)} TO ${D(c.t1)}. BASE CLOSES.`]);
    add(c.t0, 'O', code, hqTo(code), 'BASE CLOSED', [`CLOSED ${D(c.t0)}. ${c.why || (c.cause === 'storm' ? 'STORM' : 'YOUR ORDER')}.`, `REOPENS ${D(c.t1)}.`, div + held + moved > 0 && `${held} JETS HELD, ${div} DIVERTING, ${moved} TANKERS MOVED.`], { ack: true });
    add(c.t1, 'R', code, hqTo(code), 'BASE REOPENED', [`OPEN ${D(c.t1)}.`]);
  }
  for (const f of E.failures) {
    const s = E.sectors[f.sector], sp = f.spares.length ? E.spare_flights[f.spares[0]] : null, who = f.jet != null ? callSign.jet(f.jet) : '';
    const cover = sp ? `SECTOR ${f.sector + 1}: ${callSign.spare(E, f.spares[0])} ${D(sp.t_join)}.` : `SECTOR ${f.sector + 1}: NO SPARE.`;
    if (f.eject) {
      const r = (E.rescues || []).find((q) => q.sector === f.sector);
      add(f.t, 'O', who, HQ, 'CREW EJECTION', [`${place(f.lat, f.lon)}, ${D(f.t)}.`, r && `${r.crew} CREW. ${callSign.hh28(r.hh28)} ON SCENE ${D(r.t_scene)}.`, cover], { ack: true, alert: true, rescue: r || null });
    } else if (!f.grounded) {
      add(f.t, 'P', who, HQ, { jet: 'ENGINE FAULT', tanker: 'TANKER LATE', order: 'RECALLED BY ORDER' }[f.cause] || 'MISSION ABORTED', [`${place(f.lat, f.lon)}. RTB ${B[f.abort_base].code}${s.failed ? ` ${D(s.failed.t_land)}` : ''}.`, cover]);
    }
    if (f.missed_homes > 0) add(s.window_end, 'O', HQ, 'ALCON', 'HOMES MISSED', [`SECTOR ${f.sector + 1}: ${fmt.int(f.missed_homes)} HOMES. WINDOW CLOSED ${D(s.window_end)}.`], { ack: true, alert: true });
  }
  for (const l of E.lost || []) {
    const who = callSign.jet(l.jet); add(l.t0, 'O', HQ, 'ALCON', 'LOST CONTACT', [`${who}, SECTOR ${l.sector + 1}. LAST REPORT ${D(l.t0)}.`, 'ALL AIRCRAFT LISTEN AND REPORT.'], { ack: true });
    if (!l.down) add(l.t1, 'P', who, HQ, 'CONTACT REGAINED', [`RADIO FAULT. SECTOR ${l.sector + 1} ON SCHEDULE.`]);
  }
  for (const h of E.shortages || []) add(h.t, 'P', callSign.tanker(E.sorties[h.sortie].ac), HQ, 'SHORT OF FUEL', [`TRACK ${E.tracks[h.track].name}. RTB ${B[E.sorties[h.sortie].base].code}.`, ...h.moved.map((m) => `${callSign.jet(E.sectors[m.sector].jet)} TO TRACK ${E.tracks[m.track].name} ${D(m.t)}.`)]);
  for (const a of E.again || []) add(a.t_hold, 'R', E.sectors[a.sector].jet != null ? callSign.jet(E.sectors[a.sector].jet) : `SECTOR ${a.sector + 1}`, HQ, 'DELIVERY HELD', [`CHILD AWAKE, ${place(a.lat, a.lon)}.`, `RETURN ${D(a.t)}.`]);
  for (const r of E.rescues || []) {
    const who = callSign.hh28(r.hh28);
    add(r.t_scene, 'P', who, HQ, 'ON SCENE', [`${place(r.at_lat, r.at_lon)}, ${D(r.t_scene)}.`]);
    add(r.t_pickup, 'P', who, HQ, 'CREW RECOVERED', [`${r.crew} CREW ABOARD ${D(r.t_pickup)}.`, `${B[r.home_base].code} ${D(r.t_home)}.`]);
  }
  const down = lastDown(E); if (Number.isFinite(down)) add(down, 'O', HQ, 'ALCON', 'STAND DOWN', ['ALL AIRCRAFT DOWN. MISSION COMPLETE.']);
  const wx = E.weather_moves || [];
  if (wx.length) add(Math.min(...wx.map((m) => m.first)) - 60, 'P', HQ, 'ALCON', 'TANKER TRACKS MOVED', [`${wx.filter((m) => m.clear).length} TRACKS CLEAR OF STORMS.`, wx.some((m) => !m.clear) && `CANNOT MOVE: ${wx.filter((m) => !m.clear).map((m) => m.name).join(', ')}.`]);
  for (const o of orders) {
    const res = results.get(o), hours = o.hours && `${o.hours} HOURS`;
    if (o.type === 'recall') add(o.t, 'O', HQ, E.sectors[o.sector]?.jet != null ? callSign.jet(E.sectors[o.sector].jet) : `SECTOR ${o.sector + 1}`, 'RECALL ORDER', [`LEAVE SECTOR ${o.sector + 1}. RTB.`, res && `REPLANNED: ${res}`]);
    else add(o.t, 'O', HQ, o.base, 'BASE CLOSURE ORDER', [`CLOSE ${hours}${o.type === 'storm' ? ', WEATHER' : ''}, EFFECTIVE ${D(o.t)}. DIVERT INBOUND.`, res && `REPLANNED: ${res}`]);
  }
  // an order goes out before the answer to it, even in the same minute
  const first = (m) => (m.from === HQ ? 0 : 1);
  out.sort((a, b) => a.t - b.t || first(a) - first(b));
  out.forEach((m, i) => { m.nr = i + 1; });
  return out;
}
export function wrap(s, w, indent = '') {
  const lines = []; let l = '';
  for (const x of s.split(' ')) { if (l && (l + ' ' + x).length > w) { lines.push(l); l = indent + x; } else l = l ? `${l} ${x}` : x; }
  return [...lines, l];
}
// a message the way it comes off the printer
export function messageLines(m, base, w = WIDTH) {
  return [`${m.prec} ${dtg(base, m.t)}`.padEnd(w - 7) + `NR ${String(m.nr).padStart(4, '0')}`, `FM   ${m.from}`, `TO   ${m.to}`, 'BT', 'TOP SECRET NOFORN', `SUBJ ${m.subj}`,
    ...m.paras.flatMap((p, i) => wrap(`${i + 1}. ${p}`, w, '   ')), 'BT'];
}

// ---------------------------------------------------------------- launch authorization
export function checklist(E) {
  const T = E.totals, L = E.logistics, S = E.support, storms = (E.closures || []).filter((c) => c.cause === 'storm').length;
  const start = L ? L.bases.reduce((a, b) => a + b.fuel.special.start_kg + b.fuel.jet.start_kg, 0) : 0;
  const rows = [
    ['NIGHT PLAN', `${E.sectors.length} SECTORS, ${fmt.int(T.homes)} HOMES`, !(T.missed_homes > 0)],
    ['DELIVERY JETS', `${T.jets_scheduled} + ${T.jet_spares} SPARES`, true],
    ['TANKERS', `${T.tankers} + ${T.tanker_spares} SPARES`, true],
    ['FLIGHT CREWS', `${T.jet_crews} JET, ${T.tanker_crews} TANKER`, true]];
  if (L) rows.push(['FUEL AT BASES', `${fmt.int(start / 1000)} T`, L.bases.every((b) => ['special', 'jet'].every((k) => b.fuel[k].min_kg > 0 || !(b.fuel[k].need_kg > 0)))]);
  if (S) rows.push(['RESCUE', `${S.hh28.sites.length} SITES`, true], ['RELAY NETWORK', `${S.tinsel.sites.length} STATIONS`, true]);
  rows.push(['WEATHER', storms ? `${storms} STORM${storms > 1 ? 'S' : ''}` : 'CLEAR', !storms]);
  return rows.map(([what, value, ok]) => ({ what, value, ok, text: `${`${what} `.padEnd(20, '.')} ${value.padEnd(36)} ${ok ? 'READY' : 'CAUTION'}` }));
}
// the two codes on tonight's authentication card, worked out from the plan itself: a different plan has different codes
export function authCodes(E) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let h = 2166136261;
  for (const ch of `${E.time_base_utc}|${E.sectors.length}|${E.totals.jets_scheduled}|${Math.round(E.totals.homes)}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const code = () => Array.from({ length: 4 }, () => { h = (Math.imul(h, 1664525) + 1013904223) >>> 0; return A[h >>> 27]; }).join('');
  return [code(), code()];
}
