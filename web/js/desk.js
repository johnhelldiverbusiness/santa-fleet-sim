// The two columns beside the globe (status on the left, what comes next on the right) and the stand-down at the end of
// the night. Text only: rows of { text, cls }, so the tests read what the screen shows.
import { callSign, fmt, hhmmZ } from './feed.js';
import { lertcon, dtg } from './ops.js';
import { escortAt, escortSign, sleighAt } from './escort.js';
import { fmtOffset } from './timewindow.js';
const row = (a, b, w, cls = '') => ({ text: `${String(a).slice(0, w - 1 - String(b).length).padEnd(w - String(b).length)}${b}`, cls });
const gap = { text: '', cls: '' }, short = (code) => code.replace('FOB-', '');
export const bar = (f, w) => { const n = Math.round(Math.max(0, Math.min(1, f)) * w); return '█'.repeat(n) + '░'.repeat(w - n); };
// n: rows that fit. Blank rows go first when it is tight, then the end of the list.
const fitRows = (rows, n) => (rows.length <= n ? rows : rows.filter((r) => r.text).slice(0, n));
export function statusRows(E, t, { st, delivered, waiting = 0, urgent = false, escorts = [], home = null }, w, n = 99) {
  const con = lertcon(E, t), L = E.logistics, k = L ? Math.max(0, Math.min(L.bases[0].special_series.length - 1, Math.floor((t - L.series_t0) / L.series_step))) : 0, f = delivered / E.totals.homes;
  const shut = new Set((E.closures || []).filter((c) => t >= c.t0 && t < c.t1).map((c) => c.base)).size, sum = (g) => L.bases.reduce((a, b) => a + g(b), 0);
  const p = E.reindeer && sleighAt(E.reindeer.points, t), esc = escorts.find((e) => t >= e.join && t <= e.leave && escortAt(e, E.reindeer.points, t)), up = (E.rescues || []).filter((r) => t >= r.t_launch && t < r.t_home).length;
  return fitRows([row('LERTCON', con.level, w, con.level <= 2 ? 'bad' : con.level <= 4 ? 'care' : 'hi'), { text: con.why.slice(0, w), cls: '' }, gap,
    row('DELIVERED', fmt.pct(f), w, 'hi'), { text: bar(f, w), cls: '' }, row('', fmt.int(delivered), w), gap,
    row('JETS UP', `${st.deliver + st.quiet + st.refuel + st.transit + st.spare}/${E.totals.jets_scheduled}`, w), row('REFUELING', st.refuel, w), row('TANKERS UP', `${st.tAir}/${E.totals.tankers}`, w), row('RESCUE UP', up, w), row('BASES OPEN', `${E.bases.length - shut}/${E.bases.length}`, w, shut ? 'care' : ''),
    ...(L ? [row('FUEL LEFT', fmt.pct(sum((b) => b.special_series[k]) / Math.max(1, sum((b) => b.fuel.special.start_kg))), w)] : []), row('TO ACKNOWLEDGE', waiting, w, waiting ? `care${urgent ? ' blink' : ''}` : ''), gap,
    ...(p ? [row('SLEIGH 01', fmt.latlon(p.lat, p.lon).replace(/°/g, ''), w), row('ESCORT', esc ? escortSign(esc) : 'NONE', w), gap] : []),
    ...(home ? [row('HOME', home.name.toUpperCase().slice(0, w - 5), w), row((home.sky || '').slice(0, Math.max(0, w - home.left.length - 1)), home.left, w, 'hi')] : [])], n);
}
// Only what the watch could know: the plan, forecasts already issued, rescues under way. Never a failure to come.
export function nextRows(E, t, { escorts = [], home = null, last = null } = {}, w = 21, n = 12) {
  const out = [], add = (at, text) => { if (at > t && Number.isFinite(at)) out.push([at, text]); }, zones = new Map();
  for (const s of E.sectors) { const z = zones.get(s.off) || [Infinity, -Infinity]; zones.set(s.off, [Math.min(z[0], s.t_start), Math.max(z[1], s.window_end)]); }
  for (const [off, [a, b]] of zones) { add(a, `${fmtOffset(off)} START`); add(b, `${fmtOffset(off)} END`); }
  for (const c of E.closures || []) { if (c.known <= t || c.t0 <= t) { add(c.t0, `${short(E.bases[c.base].code)} CLOSES`); add(c.t1, `${short(E.bases[c.base].code)} OPENS`); } }
  for (const r of E.rescues || []) if (t >= r.t) { const g = callSign.hh28(r.hh28); for (const [at, x] of [[r.t_scene, 'THERE'], [r.t_pickup, 'PICKUP'], [r.t_home, 'LANDS']]) add(at, `${g} ${x}`); }
  for (const e of escorts) { add(e.launch, `${escortSign(e)} UP`); add(e.join, `${escortSign(e)} JOIN`); add(e.leave, `${escortSign(e)} RTB`); }
  const soonest = (l, k) => l.filter((x) => x[k] > t).sort((a, b) => a[k] - b[k])[0];
  const go = soonest(E.sectors.filter((s) => !s.failed || s.failed.t > t), 't_depart'); if (go) add(go.t_depart, `${callSign.jet(go.jet)} UP`);
  const fuel = soonest(E.requests.filter((r) => !r.off), 't'); if (fuel) add(fuel.t, `${callSign.jet(E.sectors[fuel.sector].jet)} ${w < 22 ? 'GAS' : 'FUEL'}`);
  if (home?.t != null) add(home.t, 'HOME'); if (last != null) add(last, 'LAST HOME'); add(lastDown(E), 'ALL DOWN');
  return out.sort((a, b) => a[0] - b[0]).slice(0, n).map(([at, x]) => ({ text: `${hhmmZ(E.time_base_utc, at).slice(0, w < 22 ? 5 : 6)} ${x}`.slice(0, w), cls: x === 'HOME' ? 'hi' : '' }));
}
// when the last aircraft of the night is back on the ground
export function lastDown(E) {
  let m = -Infinity; const see = (x) => { if (Number.isFinite(x) && x > m) m = x; };
  for (const s of E.sectors) { if (s.failed?.ejected || s.failed?.grounded) continue; see(s.failed ? s.failed.t_land : s.t_land); }
  for (const s of E.sorties || []) see(s.home); for (const s of E.spare_flights || []) see(s.t_land); for (const r of E.rescues || []) see(r.t_home);
  return m;
}
export function standDownLines(E, { delivered, last }) {
  const D = (x) => dtg(E.time_base_utc, x), two = (a, b) => `${`${a} `.padEnd(26, '.')} ${b}`, F = E.failures.filter((f) => !f.grounded), ej = F.filter((f) => f.eject).length, missed = E.totals.missed_homes || 0;
  const whole = Math.abs(E.totals.homes - missed - delivered) < 2 ? E.totals.homes - missed : delivered;
  return ['NORAD CMOC', 'TO ALCON', '', 'STAND DOWN', '', two('LAST DELIVERY', D(last)), two('LAST AIRCRAFT DOWN', D(lastDown(E))), '', two('HOMES DELIVERED', fmt.int(whole)), two('HOMES MISSED', fmt.int(missed)), two('JETS OUT', F.length), two('CREWS RECOVERED', `${(E.rescues || []).length} OF ${ej}`), '', missed ? 'MISSION COMPLETE WITH LOSSES.' : 'MISSION COMPLETE.', 'WATCH RELIEVED.'];
}
// a track's data block: flight level and ground speed (Mach while it holds behind the tanker), worked out from where it was and will be. it: its present leg
export function dataBlock(it, t, alt_m, mach = null) {
  if (!it?.pos) return null; const a = Math.max(it.t0, t - 0.1), b = Math.min(it.t1, t + 0.1); if (b - a < 1e-3) return null;
  const p = it.pos(a, it.t0, it.t1), q = it.pos(b, it.t0, it.t1), kt = (((Math.hypot(...p.map((x, i) => x - q[i])) * 6371) / (b - a)) * 60) / 1.852;
  return `FL${String(Math.round(alt_m / 30.48)).padStart(3, '0')}${kt >= 50 ? ` ${Math.round(kt / 10) * 10}KT` : mach ? ` M${mach}` : ''}`;
}
