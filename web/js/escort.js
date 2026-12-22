// NORAD fighters meet SLEIGH 01 as it crosses North America, hand it over from site to site, and go home. Worked out
// from the simulated path; sites are real alert or fighter bases, speeds and reach are estimates (ASSUMPTIONS.md A52).
export const SITES = [['ELMENDORF', 61.25, -149.8, 'F-22'], ['COLD LAKE', 54.4, -110.3, 'CF-18'], ['BAGOTVILLE', 48.33, -71.0, 'CF-18'], ['PORTLAND', 45.59, -122.6, 'F-15'], ['FRESNO', 36.78, -119.7, 'F-15'], ['TUCSON', 32.12, -110.9, 'F-16'],
  ['BUCKLEY', 39.7, -104.75, 'F-16'], ['ELLINGTON', 29.6, -95.16, 'F-16'], ['DULUTH', 46.84, -92.2, 'F-16'], ['TOLEDO', 41.59, -83.8, 'F-16'], ['ANDREWS', 38.81, -76.87, 'F-16'], ['BURLINGTON', 44.47, -73.15, 'F-35'], ['HOMESTEAD', 25.49, -80.38, 'F-16'], ['JACKSONVILLE', 30.49, -81.69, 'F-35']]
  .map(([name, lat, lon, type]) => ({ name, lat, lon, type }));
const REACH = 900, KEEP = 1100, OUT = 30, BACK = 15; // km, km, km a minute out and home
const R = Math.PI / 180;
export const km = (a, b) => 6371 * Math.acos(Math.max(-1, Math.min(1, Math.sin(a.lat * R) * Math.sin(b.lat * R) + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.cos((a.lon - b.lon) * R))));
const mix = (a, b, u) => ({ lat: a.lat + (b.lat - a.lat) * u, lon: a.lon + ((((b.lon - a.lon + 540) % 360) + 360) % 360 - 180) * u });
export function sleighAt(points, t) {
  if (!points?.length || t < points[0][0] || t > points.at(-1)[0]) return null;
  const k = Math.min(points.length - 2, Math.floor((t - points[0][0]) / (points[1][0] - points[0][0]))), [a, b] = [points[k], points[k + 1]];
  return mix({ lat: a[1], lon: a[2] }, { lat: b[1], lon: b[2] }, (t - a[0]) / (b[0] - a[0]));
}
export function planEscorts(E) {
  const P = E.reindeer?.points; if (!P?.length) return [];
  const out = []; let cur = null;
  for (let t = Math.ceil(P[0][0]); t <= P.at(-1)[0]; t++) {
    const p = sleighAt(P, t); if (!p) continue;
    if (cur && km(p, cur.site) > KEEP) { cur.leave = t; cur = null; }
    if (!cur) {
      const [site, d] = SITES.map((s) => [s, km(p, s)]).sort((a, b) => a[1] - b[1])[0];
      if (d <= REACH && !out.some((e) => e.site === site)) { cur = { n: out.length + 1, site, launch: t - d / OUT, join: t, leave: t, handoff: out.at(-1)?.leave === t }; out.push(cur); }
    } else cur.leave = t;
  }
  for (const e of out) e.land = e.leave + km(sleighAt(P, e.leave), e.site) / BACK;
  return out;
}
export const escortSign = (e) => `HUNTER ${String(e.n).padStart(2, '0')}`;
export function escortAt(e, points, t) {
  if (t < e.launch || t > e.land) return null;
  if (t < e.join) return mix(e.site, sleighAt(points, e.join), (t - e.launch) / Math.max(0.01, e.join - e.launch));
  if (t <= e.leave) return sleighAt(points, t);
  return mix(sleighAt(points, e.leave), e.site, (t - e.leave) / Math.max(0.01, e.land - e.leave));
}
export function escortEvents(list, points) {
  return list.flatMap((e) => { const who = escortSign(e), at = (t) => { const p = sleighAt(points, t) || e.site; return { kind: 'point', lat: p.lat, lon: p.lon }; };
    return [{ t: e.launch, level: 'info', kind: 'escort', text: `${who} SCRAMBLED, ${e.site.name}, 2 ${e.site.type}`, target: { kind: 'point', lat: e.site.lat, lon: e.site.lon } },
      { t: e.join, level: 'info', kind: 'escort', text: `${who} ${e.handoff ? 'HAS SLEIGH 01, HANDOFF COMPLETE' : 'INTERCEPT SLEIGH 01, FRIENDLY'}`, target: at(e.join) },
      { t: e.leave, level: 'info', kind: 'escort', text: `${who} OFF SLEIGH 01, RTB`, target: at(e.leave) }]; });
}
