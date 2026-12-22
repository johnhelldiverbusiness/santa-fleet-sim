// Route lines on the globe (Stage 3 tours), coloured by window state. Aircraft live in fleet.js.
import * as THREE from 'three';
import { COLOR } from './theme.js';
import { latLonToXYZ, haversineM } from './geo.js';
import { getJSON, getBuffer } from './net.js';

const R_ROUTE = 1.0025;

export async function loadRoutes(name = 'routes', base = './data/') {
  const [info, buf] = await Promise.all([
    getJSON(`${base}${name}.json`),
    getBuffer(`${base}${name}.bin`),
  ]);
  const Ctor = { '<u2': Uint16Array, '<u4': Uint32Array, '<f4': Float32Array };
  const cols = {};
  for (const f of info.layout) cols[f.name] = new Ctor[f.dtype](buf, f.offset, f.count);
  const n = info.layout[0].count;
  // per-group node ranges and cumulative km (same great-circle distances as the pipeline)
  const groups = info.groups.map(() => ({ first: Infinity, last: -1 }));
  for (let i = 0; i < n; i++) {
    const g = groups[cols.group[i]];
    g.first = Math.min(g.first, i); g.last = Math.max(g.last, i);
  }
  for (const g of groups) {
    g.cum = new Float64Array(g.last - g.first + 1);
    for (let i = g.first + 1; i <= g.last; i++) {
      g.cum[i - g.first] = g.cum[i - 1 - g.first] + haversineM(cols.lat[i - 1], cols.lon[i - 1], cols.lat[i], cols.lon[i]) / 1000;
    }
  }
  return { info, cols, n, groups };
}

export function slerpXYZ(a, b, f, r = 1) {
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const om = Math.acos(dot);
  if (om < 1e-9) return [a[0] * r, a[1] * r, a[2] * r];
  const s = Math.sin(om), ka = Math.sin((1 - f) * om) / s, kb = Math.sin(f * om) / s;
  return [(ka * a[0] + kb * b[0]) * r, (ka * a[1] + kb * b[1]) * r, (ka * a[2] + kb * b[2]) * r];
}

// point at distance x (km) along group gi's path
export function pathPoint(routes, gi, x, r = 1) {
  const g = routes.groups[gi], { cols } = routes, cum = g.cum;
  let lo = 0, hi = cum.length - 1;
  if (x <= 0 || hi === 0) return latLonToXYZ(cols.lat[g.first], cols.lon[g.first], r);
  if (x >= cum[hi]) return latLonToXYZ(cols.lat[g.last], cols.lon[g.last], r);
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= x) lo = m; else hi = m; }
  const f = (x - cum[lo]) / Math.max(1e-9, cum[hi] - cum[lo]);
  const a = latLonToXYZ(cols.lat[g.first + lo], cols.lon[g.first + lo], 1);
  const b = latLonToXYZ(cols.lat[g.first + hi], cols.lon[g.first + hi], 1);
  return slerpXYZ(a, b, f, r);
}

export function createRouteLayer(globe, routes) {
  const { info, cols } = routes;
  const unit = (i) => latLonToXYZ(cols.lat[i], cols.lon[i], 1);
  const pos = [], groupRange = info.groups.map(() => [Infinity, -Infinity]);
  routes.groups.forEach((g, gi) => {
    for (let i = g.first + 1; i <= g.last; i++) {
      const a = unit(i - 1), b = unit(i);
      const km = g.cum[i - g.first] - g.cum[i - 1 - g.first];
      const steps = Math.max(1, Math.ceil(km / 150));
      for (let s = 0; s < steps; s++) {
        const r = groupRange[gi];
        r[0] = Math.min(r[0], pos.length / 3);
        pos.push(...slerpXYZ(a, b, s / steps, R_ROUTE), ...slerpXYZ(a, b, (s + 1) / steps, R_ROUTE));
        r[1] = Math.max(r[1], pos.length / 3);
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const colors = new Float32Array((pos.length / 3) * 4); // rgba: alpha is 0 or 1 only (shown or not, no blending)
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, alphaTest: 0.5 }));
  globe.scene.add(lines);
  // EGA: routes still to fly are hidden, the ones being flown now dark grey, finished ones hidden again
  const DIM = [0, 0, 0, 0], OPEN = COLOR ? [0.667, 0.667, 0.667, 1] : [0.333, 0.333, 0.333, 1], DONE = COLOR ? [0.333, 0.333, 0.333, 1] : [0, 0, 0, 0];
  let last = null;
  return {
    update(t) {
      const state = info.groups.map((g) => (t < g.start ? 0 : t < g.end ? 1 : 2));
      const key = state.join('');
      if (key === last) return;
      last = key;
      state.forEach((s, gi) => {
        const [a, b] = groupRange[gi];
        if (!(b > a)) return;
        const c = s === 1 ? OPEN : s === 2 ? DONE : DIM;
        for (let v = a; v < b; v++) colors.set(c, v * 4);
      });
      geo.attributes.color.needsUpdate = true;
    },
    setVisible(on) { lines.visible = on; },
    dispose() { globe.scene.remove(lines); geo.dispose(); lines.material.dispose(); },
  };
}
