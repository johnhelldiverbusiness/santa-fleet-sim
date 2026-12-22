// The whole night on one page: every home delivered so far as a dot, missed ones in red, spares' flights as lines,
// losses numbered on the map and listed below it.
import { callSign, hhmmZ, fmt } from './feed.js';
import { dtg } from './ops.js';
import { form, foot } from './report.js';
import { linePixels } from './ui.js';
export const MAP_W = 448, MAP_H = 190; const LAT0 = 84, LAT1 = -58;
export const xy = (lat, lon) => [Math.round(((lon + 180) / 360) * (MAP_W - 1)), Math.round(((LAT0 - lat) / (LAT0 - LAT1)) * (MAP_H - 1))];
export function losses(E, t) {
  const res = (s) => (E.rescues || []).find((r) => r.sector === s);
  return E.failures.filter((f) => !f.grounded && f.t <= t).sort((a, b) => a.t - b.t).map((f, i) => {
    const r = f.eject && res(f.sector), why = f.eject ? (r && r.t_pickup <= t ? 'SAFE' : 'DOWN') : { jet: 'FAULT', tanker: 'TANKER', order: 'RECALL' }[f.cause] || 'ABORT';
    return { n: i + 1, lat: f.lat, lon: f.lon, eject: !!f.eject, text: `${String(i + 1).padStart(2)} ${(f.jet != null ? callSign.jet(f.jet) : `SECTOR ${f.sector + 1}`).padEnd(11)}${hhmmZ(E.time_base_utc, f.t)} ${why}` };
  });
}
export function mapLines(E, t, delivered) {
  const L = losses(E, t).map((x) => x.text), half = Math.ceil(L.length / 2), shut = (E.closures || []).filter((c) => c.t0 <= t);
  const missed = E.failures.filter((f) => f.missed_homes > 0 && E.sectors[f.sector].window_end <= t).reduce((a, f) => a + f.missed_homes, 0);
  return [form(16, 'AFTER ACTION MAP', 56), '', `${fmt.int(delivered)} HOMES DELIVERED, ${fmt.int(missed)} MISSED`, `JETS OUT ${L.length}, SPARE FLIGHTS ${E.spare_flights.filter((f) => f.t_launch <= t).length}, BASES CLOSED ${shut.length}`, '',
    ...Array.from({ length: half }, (_, i) => `${L[i].padEnd(28)}${L[i + half] || ''}`.trimEnd()), ...(shut.length ? ['', ...shut.map((c) => `X  ${E.bases[c.base].code.padEnd(11)}CLOSED ${dtg(E.time_base_utc, c.t0)} TO ${dtg(E.time_base_utc, c.t1)}`)] : []), '', foot(16, 56)];
}
// nodes: { lat, lon } columns of the route points; coast: line pieces from splitBorders
export function drawMap(cv, E, t, nodes, coast, ink) {
  cv.width = MAP_W; cv.height = MAP_H; const c = cv.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, MAP_W, MAP_H);
  const line = (a, b, step = 1) => { if (Math.abs(a[0] - b[0]) > MAP_W / 2) return; let n = 0; linePixels(...a, ...b, (x, y) => { if (n++ % step === 0) c.fillRect(x, y, 1, 1); }); };
  c.fillStyle = ink('dgrey'); for (const s of coast || []) line(xy(s[1], s[0]), xy(s[3], s[2]));
  const over = new Map(); for (const s of E.sectors) for (let i = s.n0; i <= s.n1; i++) over.set(i, s.window_end);
  c.fillStyle = ink('lgrey'); const bad = []; for (let i = 0; i < E.delivered.length; i++) { const d = E.delivered[i]; if (d <= t) c.fillRect(...xy(nodes.lat[i], nodes.lon[i]), 1, 1); else if (Number.isNaN(d) && over.get(i) <= t) bad.push(i); }
  c.fillStyle = ink('white'); for (const f of E.spare_flights) if (f.t_launch <= t) { const b = E.bases[f.base]; line(xy(b.lat, b.lon), xy(nodes.lat[f.from_node], nodes.lon[f.from_node]), 3); }
  c.fillStyle = ink('lred'); for (const i of bad) c.fillRect(...xy(nodes.lat[i], nodes.lon[i]), 2, 2);
  c.font = '14px "IBM EGA"'; c.textBaseline = 'top'; const used = [];
  const label = (s, x, y, color) => { const w = s.length * 8; for (const [a, b] of [[x + 5, y - 7], [x - 5 - w, y - 7], [x - (w >> 1), y + 4], [x - (w >> 1), y - 18]]) { if (a < 0 || b < 0 || a + w > MAP_W || b + 14 > MAP_H || used.some((u) => a < u[0] + u[2] && a + w > u[0] && b < u[1] + 12 && b + 12 > u[1])) continue; used.push([a, b, w]); c.fillStyle = '#000'; c.fillRect(a, b + 1, w, 11); c.fillStyle = color; c.fillText(s, a, b); return; } };
  for (const x of losses(E, t)) { const [a, b] = xy(x.lat, x.lon), k = ink(x.eject ? 'lred' : 'yellow'); c.fillStyle = k; for (let i = -2; i <= 2; i++) { c.fillRect(a + i, b + i, 1, 1); c.fillRect(a + i, b - i, 1, 1); } label(String(x.n), a, b, k); }
  const isShut = (b) => (E.closures || []).some((q) => E.bases[q.base] === b && q.t0 <= t); // closed ones first: they keep their names
  for (const b of [...E.bases].sort((p, q) => isShut(q) - isShut(p))) { const [x, y] = xy(b.lat, b.lon), shut = isShut(b); c.fillStyle = '#000'; c.fillRect(x - 2, y - 2, 5, 5); c.fillStyle = ink(shut ? 'lred' : 'white'); c.fillRect(x - 2, y - 2, 5, 1); c.fillRect(x - 2, y + 2, 5, 1); c.fillRect(x - 2, y - 2, 1, 5); c.fillRect(x + 2, y - 2, 1, 5); label(b.code.replace('FOB-', ''), x, y, ink(shut ? 'lred' : 'lgrey')); }
}
