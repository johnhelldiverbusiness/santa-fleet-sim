// Real space weather (NOAA SWPC) and what it does here: the aurora on the map, HF radio, and the relay network.
// HF follows the official R and S scales. The relay rule is ours, for the story (ASSUMPTIONS.md A55).
import { latLonToXYZ } from './geo.js';
import { kmBetween } from './live.js';
export const FADE = 20; // aurora chance, %, from which a relay below it loses reach: 1% for each 1% above
// chance of aurora overhead, %, from NOAA's forecast thinned to every 2 degrees: [lon, lat, %] with small values left out
export function auroraGrid(list) { const g = new Uint8Array(180 * 91); for (const [lon, lat, p] of list || []) g[((lat + 90) >> 1) * 180 + ((((lon % 360) + 360) % 360) >> 1)] = p; return g; }
export const auroraAt = (g, lat, lon) => g[Math.round((lat + 90) / 2) * 180 + (Math.round(((((lon % 360) + 360) % 360)) / 2) % 180)];
export const relayReach = (p) => (p < FADE ? 1 : Math.max(0.2, 1 - (p - FADE) / 100));
export function hf(scales) {
  const R = scales?.R ?? 0, S = scales?.S ?? 0;
  return { day: R >= 3 ? 'OUT' : R >= 1 ? 'WEAK' : 'NORMAL', polar: S >= 4 ? 'OUT' : S >= 1 ? 'WEAK' : 'NORMAL' };
}
// { total, degraded, short: bases with fewer relays in reach than the plan asks for, peak: highest aurora chance }
export function relayNet(tinsel, bases, space) {
  const g = auroraGrid(space?.aurora); let peak = 0; for (const p of g) if (p > peak) peak = p;
  const sites = tinsel.sites.map(([lat, lon]) => ({ lat, lon, r: relayReach(auroraAt(g, lat, lon)) })), weak = sites.filter((s) => s.r < 1).length;
  const short = weak ? bases.filter((b) => sites.filter((s) => Math.abs(s.lat - b.lat) < 6 && kmBetween(s, b) <= tinsel.radius_km * s.r).length < tinsel.coverage).map((b) => b.code) : [];
  return { total: sites.length, degraded: weak, short, peak };
}
export function createAuroraLayer(THREE, globe, inFront, [dim, bright]) {
  const make = (color) => { const geo = new THREE.BufferGeometry(), pts = new THREE.Points(geo, inFront(new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, color }))); pts.frustumCulled = false; globe.scene.add(pts); return pts; };
  const lo = make(dim), hi = make(bright), fill = (o, l) => o.geometry.setAttribute('position', new THREE.Float32BufferAttribute(l.flatMap(([lon, lat]) => [...latLonToXYZ(lat, lon, 1.017)]), 3)); // the lights are about 110 km up
  return { set(list) { fill(lo, list.filter((x) => x[2] >= 5 && x[2] < FADE)); fill(hi, list.filter((x) => x[2] >= FADE)); }, show(on) { lo.visible = hi.visible = on; } };
}
