// What one radar can see. The sites are real warning and space-track radars of the 1980s; the range is the radio
// horizon for the height of the target, so a jet at 24 km shows much farther out than an airliner.
import { linePixels } from './ui.js';
import { latLonToXYZ } from './geo.js';
export const SITES = [{ name: 'THULE', lat: 76.57, lon: -68.3, h: 420 }, { name: 'CLEAR', lat: 64.29, lon: -149.19, h: 180 }, { name: 'FYLINGDALES', lat: 54.36, lon: -0.67, h: 260 }, { name: 'OTIS', lat: 41.75, lon: -70.54, h: 80 }, { name: 'BEALE', lat: 39.14, lon: -121.35, h: 115 }, { name: 'CAVALIER', lat: 48.72, lon: -97.9, h: 350 }, { name: 'EGLIN', lat: 30.57, lon: -86.21, h: 40 }, { name: 'SHEMYA', lat: 52.74, lon: 174.09, h: 70 }];
export const RANGE = 800, KM = 6371, rad = Math.PI / 180;
export const horizon = (h1, h2) => 4.12 * (Math.sqrt(Math.max(0, h1)) + Math.sqrt(Math.max(0, h2))); // km, heights in metres
export function polar(a, b) { // range in km and true bearing from a to b
  const f1 = a.lat * rad, f2 = b.lat * rad, d = (b.lon - a.lon) * rad, h = Math.sin((f2 - f1) / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(d / 2) ** 2;
  return { km: 2 * KM * Math.asin(Math.min(1, Math.sqrt(h))), brg: (Math.atan2(Math.sin(d) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(d)) / rad + 360) % 360 };
}
// targets: { lat, lon, alt (m), name, kind }
export const seen = (site, targets) => targets.map((x) => ({ ...x, ...polar(site, x) })).filter((x) => x.km <= Math.min(RANGE, horizon(site.h, x.alt))).sort((a, b) => (a.kind === 'civil') - (b.kind === 'civil') || a.km - b.km);
export const rowsOf = (list, n) => ['TRACK         LEVEL  RANGE  BRG', ...list.slice(0, n).map((x) => `${x.name.slice(0, 13).padEnd(14)}FL${String(Math.round(x.alt / 30.48)).padStart(3, '0')} ${String(Math.round(x.km)).padStart(4)}KM  ${String(Math.round(x.brg) % 360).padStart(3, '0')}`), ...(list.length > n ? [`+${list.length - n} MORE`] : []), ...(list.length ? [] : ['NO TRACKS'])];
export function drawScope(cv, site, list, coast, ink, sweep) {
  const N = 288, R = 136, C = N / 2; if (cv.width !== N) cv.width = cv.height = N; const g = cv.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, N, N);
  const px = (km, brg) => [Math.round(C + (km / RANGE) * R * Math.sin(brg * rad)), Math.round(C - (km / RANGE) * R * Math.cos(brg * rad))], dot = (x, y, s = 1) => g.fillRect(x, y, s, s);
  const line = (a, b, step = 1) => { let n = 0; linePixels(...a, ...b, (x, y) => { if (n++ % step === 0 && (x - C) ** 2 + (y - C) ** 2 <= R * R) dot(x, y); }); };
  g.fillStyle = ink('dgrey'); const s0 = latLonToXYZ(site.lat, site.lon, 1), near = (la, lo) => { const p = latLonToXYZ(la, lo, 1); return p[0] * s0[0] + p[1] * s0[1] + p[2] * s0[2] > 0.985; };
  for (const s of coast || []) if (near(s[1], s[0])) { const a = polar(site, { lat: s[1], lon: s[0] }), b = polar(site, { lat: s[3], lon: s[2] }); line(px(a.km, a.brg), px(b.km, b.brg)); }
  for (let r = 200; r <= RANGE; r += 200) for (let k = 0; k < 360; k += r === RANGE ? 1 : 3) dot(...px(r, k));
  g.fillStyle = ink('lgrey'); for (let k = 0; k < 360; k += 30) line(px(RANGE * 0.96, k), px(RANGE, k)); if (sweep != null) line([C, C], px(RANGE, sweep));
  g.font = '14px "IBM EGA"'; g.textBaseline = 'top'; const used = [];
  for (const x of list) { const [a, b] = px(x.km, x.brg), civil = x.kind === 'civil'; g.fillStyle = ink(civil ? 'dgrey' : x.care ? 'yellow' : 'white'); dot(a - 1, b - 1, civil ? 2 : 3); if (civil) continue; const t = x.name.replace(/^SLEIGH |ISTLETOE /, ''), w = t.length * 8, q = [a + w + 6 > N ? a - w - 4 : a + 5, b - 7]; if (used.some((u) => Math.abs(u[1] - q[1]) < 13 && q[0] < u[0] + u[2] && u[0] < q[0] + w)) continue; used.push([...q, w]); g.fillText(t, ...q); }
}
