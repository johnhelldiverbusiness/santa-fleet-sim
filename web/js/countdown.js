// The last hour before the first launch: the bases report in, in the order they fly. A base that will be shut by a
// storm at launch says so. Text only, for the column beside the globe and the feed.
import { hhmmZ } from './feed.js';
export const HOUR = 60;
export const launchT = (E) => Math.min(...E.sectors.map((s) => s.t_depart));
// [{ base, code, t, go }]: when each base reports, from T-55 to T-5
export function reports(E) {
  const T0 = launchT(E), first = E.bases.map((_, i) => Math.min(Infinity, ...E.sectors.filter((s) => s.base_dep === i).map((s) => s.t_depart)));
  const order = E.bases.map((_, i) => i).sort((a, b) => first[a] - first[b] || a - b), step = 50 / Math.max(1, order.length - 1);
  return order.map((i, k) => ({ base: i, code: E.bases[i].code, t: T0 - 55 + k * step, go: !(E.closures || []).some((c) => c.base === i && T0 >= c.t0 && T0 < c.t1) }));
}
export const counting = (E, t) => { const T0 = launchT(E); return t >= T0 - HOUR && t < T0; };
export function countdownRows(E, t, w, n) {
  const R = reports(E), s = Math.max(0, Math.round((launchT(E) - t) * 60)), p = (x) => String(x).padStart(2, '0'), two = (a, b) => `${a.padEnd(w - b.length)}${b}`;
  const done = R.filter((r) => r.t <= t), room = Math.max(1, n - 5), from = Math.max(0, Math.min(R.length - room, done.length - room + 2));
  return [{ text: two('LAUNCH', `T-${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`), cls: 'hi' }, { text: two('BASES READY', `${done.filter((r) => r.go).length}/${R.length}`), cls: '' }, { text: '', cls: '' },
    ...R.slice(from, from + room).map((r) => ({ text: two(r.code, r.t > t ? '-' : r.go ? 'READY' : 'WEATHER'), cls: r.t > t ? '' : r.go ? 'hi' : 'care' }))].slice(0, n);
}
export function countdownEvents(E) {
  const T0 = launchT(E), R = reports(E), no = R.filter((r) => !r.go).length, ev = (t, text, target = null, level = 'info') => ({ t, level, kind: 'ready', text, target });
  return [...R.map((r) => ev(r.t, `${r.code} ${r.go ? 'READY' : 'NOT READY: WEATHER'}`, { kind: 'base', id: r.base }, r.go ? 'info' : 'caution')), ev(T0 - 3, no ? `${R.length - no} OF ${R.length} BASES READY` : 'ALL BASES READY'), ev(T0 - 0.01, `LAUNCH ${hhmmZ(E.time_base_utc, T0)}`)];
}
