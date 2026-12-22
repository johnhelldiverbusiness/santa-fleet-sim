// One jet's status sheet, laid out like the form on its crew chief's board. Text only, from the engine's night.
import { callSign, fmt, hhmmZ } from './feed.js';
import { form, foot } from './report.js';
const W = 56, two = (a, b) => `${`${a} `.padEnd(20, '.')} ${b}`;
// fuel aboard, worked back from what it lands with: cruise burn, and each refueling still to come. An estimate.
export function fuelAt(E, s, t) {
  if (!Number.isFinite(s.fuel_land) || s.failed || t < s.t_depart || t > s.t_land) return null;
  const m = E.models, c0 = m[0], burn = (a, b, r) => Math.max(0, b - Math.max(a, t)) * 60 * r; let f = s.fuel_land;
  const path1 = s.t_end, back = s.again?.t ?? s.t_end, landing = c0.landing_s / 60;
  f += c0.landing_kg * Math.min(1, Math.max(0, (s.t_land - t) / landing)) + burn(s.t_back, s.t_land - landing, c0.burn_kg_s) + burn(path1, back, c0.burn_kg_s);
  for (const g of s.segs) if (g.k === 'path') f += burn(g.t0, g.t1, m[g.m].burn_kg_s);
  for (const r of E.requests) if (r.sector === s.id && !r.off) { const c = c0.cycle, a = r.t - (c.descent_s + c.join_s) / 60, b = r.t + r.dur + c.climb_s / 60; if (t < b) { const u = t <= a ? 1 : 1 - (t - a) / (b - a); f += u * (c.burn_kg - r.kg); } }
  const out = c0.takeoff_s / 60; f += burn(s.t_depart + out, s.t_start, c0.burn_kg_s) + c0.takeoff_kg * Math.max(0, 1 - (t - s.t_depart) / out);
  return Math.max(0, Math.min(c0.usable_kg, f));
}
export const nextStop = (E, s, t) => {
  const r = E.requests.filter((q) => q.sector === s.id && !q.off && q.t > t).sort((a, b) => a.t - b.t)[0], B = E.bases;
  if (s.failed && t >= s.failed.t) return s.failed.ejected ? 'NONE' : `${B[s.failed.abort_base].code} ${hhmmZ(E.time_base_utc, s.failed.t_land)}`;
  return r ? `FUEL, TRACK ${E.tracks[r.track].name} ${hhmmZ(E.time_base_utc, r.t)}` : `${B[s.base_arr].code} ${hhmmZ(E.time_base_utc, s.t_land)}`;
};
// j: the jet of fleet.js; now: { status, block } from the page
export function sheetLines(E, j, t, { status, block = null, crew = 2, delivered = () => 0 }) {
  const z = (m) => hhmmZ(E.time_base_utc, m), S = E.jets.find((x) => x.id === j.id).sectors.map((i) => E.sectors[i]).filter((s) => s.jet === j.id).sort((a, b) => a.t_depart - b.t_depart);
  const s = S.find((x) => t >= x.t_depart && t <= (x.failed?.t_land ?? x.t_land)), next = S.find((x) => x.t_depart > t), fuel = s && fuelAt(E, s, t), mute = (E.lost || []).find((l) => l.jet === j.id && t >= l.t0 && t < l.t1), out = S.find((x) => x.failed && x.failed.t <= t);
  const [fl, sp] = (block || '').split(' '), cap = E.models[0].usable_kg;
  return [form(18, 'AIRCRAFT STATUS', W), '', two('AIRCRAFT', `${callSign.jet(j.id)}  SR-72S`), two('HOME', E.bases[j.home].code), two('AS OF', z(t)), '', '1. NOW',
    two('STATUS', mute ? `NO CONTACT SINCE ${z(mute.t0)}` : status),
    ...(mute ? [] : s ? [fl && fl.startsWith('FL') && two('LEVEL', fl), sp && two('SPEED', sp.replace('KT', ' KT')), fuel != null && two('FUEL, EST', `${fmt.t(fuel)} (${Math.round((100 * fuel) / cap)}%)`), two('NEXT STOP', nextStop(E, s, t)), two('CREW', `${crew}, UP ${fmt.dur(t - s.t_depart)}`)] : [next ? two('NEXT TAKE-OFF', `${E.bases[next.base_dep].code} ${z(next.t_depart)}`) : two('NEXT TAKE-OFF', 'NONE TONIGHT')]),
    two('SERVICEABLE', out ? 'NO' : 'YES'), out && two('FAULT', `${out.failed.ejected ? 'AIRCRAFT LOST' : 'ENGINE'} ${z(out.failed.t)}`), '', '2. TONIGHT', 'SECTOR  OFF    LAND   FUEL  HOMES',
    ...S.map((x) => `${String(x.id + 1).padEnd(8)}${z(x.t_depart)} ${z(x.failed ? x.failed.t_land : x.t_land)} ${String(x.refuels + (x.post ? 1 : 0) + (x.pre ? 1 : 0)).padStart(3)}X  ${fmt.int(delivered(x.id, t))} OF ${fmt.int(x.homes)}`), '', foot(18, W)].filter((l) => l || l === '');
}
