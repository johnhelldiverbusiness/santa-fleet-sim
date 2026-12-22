// The watch: the row of clocks in the War Room, and the briefing for whoever comes back after a break. Text only.
import { dtg } from './ops.js';
import { fmt } from './feed.js';
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'], p2 = (n) => String(n).padStart(2, '0');
export const AWAY_MS = 10 * 60000; // a shorter break needs no briefing
export function zoneOffset(ms, timeZone) { // minutes from UTC at that moment
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(ms).map((x) => [x.type, +x.value]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000) / 60000);
}
// [{ name, time, day }]. The North Pole has no time zone; like the stations there without one, it keeps Zulu.
export function clocks(ms, home = null, here = undefined) {
  const at = (name, off) => { const d = new Date(ms + off * 60000); return { name, time: `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`, day: `${p2(d.getUTCDate())} ${MON[d.getUTCMonth()]}` }; };
  return [at('ZULU', 0), at('CHEYENNE', zoneOffset(ms, 'America/Denver')), at('NORTH POLE', 0), home ? at(home.name.toUpperCase().slice(0, 12), home.off) : at('LOCAL', zoneOffset(ms, here))];
}
const two = (a, b) => `${`${a} `.padEnd(26, '.')} ${b}`;
export const away = (ms) => { const m = Math.max(0, Math.round(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor(m / 60) % 24; return d ? `${d} D ${h} H` : h ? `${h} H ${m % 60} MIN` : `${m} MIN`; };
// prev and now: { at, night, live, t, delivered, real: { storms, aircraft, below, kp } }. The same live night: what
// happened in between. Another night: how the last one was left, and tonight.
export function briefing(E, prev, now, { home = null, waiting = 0 } = {}) {
  const D = (t) => dtg(E.time_base_utc, t), Z = (ms) => dtg(new Date(ms).toISOString(), 0), same = now.live && prev.live && prev.night === now.night && now.t >= prev.t, B = E.bases;
  const between = (l, k) => (l || []).filter((x) => x[k] > prev.t && x[k] <= now.t), out = ['NORAD CMOC', 'WATCH BRIEFING', '', two('LAST ON WATCH', Z(prev.at)), two('AWAY', away(now.at - prev.at)), ''];
  if (same) {
    const F = between(E.failures, 't').filter((f) => !f.grounded), C = between(E.closures, 't0'), O = between(E.closures, 't1');
    out.push(`SINCE ${D(prev.t)}`, two('HOMES DELIVERED', `+${fmt.int(now.delivered - prev.delivered)}`), two('SECTORS COMPLETE', `+${between(E.sectors, 't_end').length}`), two('JETS OUT', F.length), two('EJECTIONS', F.filter((f) => f.eject).length), two('CREWS RECOVERED', between(E.rescues, 't_pickup').length),
      ...C.map((c) => two(`${B[c.base].code} CLOSED`, D(c.t0))), ...O.map((c) => two(`${B[c.base].code} REOPENED`, D(c.t1))), two('AWAITING ACK', waiting));
  } else {
    const C = (E.closures || []).filter((c) => c.t0 >= now.t);
    out.push(prev.night, two('LEFT AT', D(prev.t)), two('HOMES DELIVERED', fmt.int(prev.delivered)), '', now.night, two('TIME', D(now.t)), two('SECTORS', E.sectors.length), two('CLOSURES FORECAST', C.length), ...C.map((c) => `   ${B[c.base].code.padEnd(11)}${D(c.t0)} TO ${D(c.t1)}`));
  }
  if (home) out.push(two('HOME', `${home.name.toUpperCase().slice(0, 16)}, ${home.t == null ? 'MISSED' : `${home.t <= now.t ? 'DELIVERED' : 'DUE'} ${D(home.t)}`}`));
  const r = (what, k, f = fmt.int) => two(what, now.real[k] == null ? 'WAITING' : `${f(now.real[k]).padEnd(8)}${prev.real?.[k] == null ? '' : `WAS ${f(prev.real[k])}`}`.trimEnd());
  out.push('', 'REAL WORLD', r('STORM SYSTEMS', 'storms'), r('BASES BELOW LIMITS', 'below'), r('AIRCRAFT AIRBORNE', 'aircraft'), r('KP INDEX', 'kp', (x) => x.toFixed(1)));
  return out;
}
