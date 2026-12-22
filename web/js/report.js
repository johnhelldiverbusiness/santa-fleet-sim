// The morning report: the night so far, or the whole of it once the last present is down. Text only, one page.
import { dtg } from './ops.js';
// our own form numbers, on everything that prints
export const form = (n, name, w = 69) => { const a = `CMC FORM ${n}`; return `${a}${name.padStart(w - a.length)}`; };
export const foot = (n, w = 69) => { const a = `CMC FORM ${n}, DEC 82`, b = 'PAGE 1 OF 1'; return `${a}${b.padStart(w - a.length)}`; };
import { callSign, fmt } from './feed.js';
import { escortSign } from './escort.js';
const W = 69, two = (a, b) => `${`${a} `.padEnd(26, '.')} ${b}`;
export function morningReport(E, t, { delivered, last, escorts = [], home = null }) {
  const B = E.bases, D = (m) => dtg(E.time_base_utc, m), final = t >= last, upTo = (l, k) => (l || []).filter((x) => x[k] <= t);
  const F = upTo(E.failures, 't').filter((f) => !f.grounded), ej = F.filter((f) => f.eject), C = upTo(E.closures, 't0'), S = upTo(E.rescues, 't_pickup'), mv = E.weather_moves || [], esc = upTo(escorts, 'join');
  const missed = E.failures.filter((f) => f.missed_homes > 0 && E.sectors[f.sector].window_end <= t).reduce((a, f) => a + f.missed_homes, 0);
  if (final && Math.abs(E.totals.homes - missed - delivered) < 2) delivered = E.totals.homes - missed; // the same sum, rounded differently
  const out = [form(15, 'MORNING REPORT', 56), '', 'TOP SECRET NOFORN', '', `FM   NORAD CMOC`, `SUBJ MORNING REPORT, ${final ? 'FINAL' : 'INTERIM'}`, `DTG  ${D(t)}`, 'BT', '', '1. MISSION',
    two('HOMES DELIVERED', `${fmt.int(delivered)} OF ${fmt.int(E.totals.homes)}`), two('HOMES MISSED', fmt.int(missed)), two('SECTORS COMPLETE', `${E.sectors.filter((s) => (s.again?.t ?? s.t_end) <= t).length} OF ${E.sectors.length}`), final && two('LAST DELIVERY', D(last)), '',
    '2. LOSSES', two('JETS OUT', F.length), two('EJECTIONS', ej.length), two('CREWS RECOVERED', `${S.length} OF ${ej.length}`),
    ...ej.map((f) => `   ${callSign.jet(f.jet)} ${D(f.t)}`), '',
    '3. BASES CLOSED', ...(C.length ? C.map((c) => `   ${B[c.base].code.padEnd(11)}${D(c.t0)} TO ${D(c.t1)}`) : ['   NONE']), '',
    '4. WEATHER', two('TANKER TRACKS MOVED', mv.filter((m) => m.clear).length), two('TRACKS IN STORMS', mv.filter((m) => !m.clear).length), '',
    '5. ESCORT', ...(esc.length ? esc.map((e) => `   ${escortSign(e)}  ${e.site.name.padEnd(13)}${e.site.type.padEnd(6)}${D(e.join)}`) : ['   NONE']), '',
    home && '6. HOME', home && `   ${home.name.toUpperCase().slice(0, 28)}  ${home.t == null ? 'MISSED' : home.t <= t ? `DELIVERED ${D(home.t)}` : `DUE ${D(home.t)}`}${home.who ? `, ${home.who}` : ''}`, home && '', 'BT', 'TOP SECRET NOFORN', '', foot(15, 56)];
  return out.filter((x) => x || x === '').map((l) => String(l).slice(0, W));
}
