// The Santa tracker: a town to its grid cell, its cluster on tonight's route, the aircraft that serves it and the minute
// its presents land. Pure functions of the engine result, so the tests check the same thing the page shows.
import { callSign } from './feed.js';

const norm = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
// "PARIS", "PARIS, FRANCE", "SPRINGFIELD ILLINOIS" -> best matches, biggest towns first
export function findPlaces(list, query, max = 8) {
  const [head, ...rest] = query.split(',').map(norm), q = head, more = rest.join(' ');
  if (!q) return [];
  const score = (p) => {
    const n = norm(p[0]), where = norm(`${p[1]} ${p[2]}`);
    if (more && !where.includes(more)) return 0;
    if (n === q) return 3;
    if (n.startsWith(q)) return 2;
    if (!more) for (let i = q.indexOf(' '); i > 0; i = q.indexOf(' ', i + 1)) if (n === q.slice(0, i) && where.includes(q.slice(i + 1))) return 3;
    return q.length > 2 && n.includes(q) ? 1 : 0;
  };
  return list.map((p) => [score(p), p]).filter((x) => x[0]).sort((a, b) => b[0] - a[0] || b[1][5] - a[1][5]).slice(0, max)
    .map(([, p]) => ({ name: p[0], region: p[1], country: p[2], lat: p[3], lon: p[4], pop: p[5] }));
}

const km = (la1, lo1, la2, lo2) => {
  const r = Math.PI / 180, a = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(a)));
};
// place + { data, homes (per record), routes, E } -> tonight's delivery there
export function trackPlace(place, { data, homes, routes, E }) {
  const { cols, meta } = data, deg = meta.grid_deg;
  const row = Math.floor((90 - place.lat) / deg), col = Math.floor((place.lon + 180) / deg);
  // the record with the most homes in the town's own 0.25-degree cell; failing that, the nearest cell with homes
  let rec = -1, best = 0, near = -1, nd = Infinity;
  for (let i = 0; i < meta.count; i++) {
    if (!(homes[i] > 0)) continue;
    const dr = cols.cell_row[i] - row, dc = cols.cell_col[i] - col;
    if (dr === 0 && dc === 0) { if (homes[i] > best) { best = homes[i]; rec = i; } } else if (rec < 0 && Math.abs(dr) < 12 && Math.abs(dc) < 24) {
      const d = km(place.lat, place.lon, 90 - (cols.cell_row[i] + 0.5) * deg, (cols.cell_col[i] + 0.5) * deg - 180);
      if (d < nd) { nd = d; near = i; }
    }
  }
  const exact = rec >= 0; if (!exact) rec = near;
  if (rec < 0) return null;
  const node = routes.cols.record_node[rec], t = E.delivered[node], sector = E.sectors.findIndex((s) => node >= s.n0 && node <= s.n1);
  const s = E.sectors[sector], z = meta.zones[cols.tz[rec]];
  // a spare delivers it if the sector's own jet had dropped out before getting there
  let who = null, spare = null;
  if (s.failed && node > s.failed.node - (s.failed.grounded ? 1 : 0)) {
    const f = E.failures.find((x) => x.sector === sector);
    for (const id of f?.spares || []) { const g = E.spare_flights[id], a = Math.min(g.from_node, g.to_node), b = Math.max(g.from_node, g.to_node); if (node >= a && node <= b) spare = id; }
    if (spare != null) who = callSign.spare(E, spare);
  } else who = callSign.jet(s.jet);
  return { place, rec, node, sector, exact, t: Number.isFinite(t) ? t : null, who, spare, jet: spare == null ? s.jet : null, off: z.off_start, tzid: z.tzid, open: z.start, close: z.end,
    homes_cell: homes[rec], from_km: km(place.lat, place.lon, routes.cols.lat[node], routes.cols.lon[node]), release_t: Number.isFinite(t) ? t - (E.plan.tf || 0) : null };
}
