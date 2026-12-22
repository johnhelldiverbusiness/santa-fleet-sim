// Wind barbs at the jets' height (30 hPa, about 24 km), from the same forecast the plan uses. The staff points to where
// the wind comes from; half feather 5 kt, feather 10 kt, pennant 50 kt, on the other side south of the equator.
import * as THREE from 'three';
import { latLonToXYZ } from './geo.js';

// lines of one barb in its own units: [east0, north0, east1, north1], staff of length 1 from the station outward
export function barb(u, v, south = false) {
  const kt = Math.round((Math.hypot(u, v) * 1.943844) / 5) * 5; if (kt < 5) return [];
  const m = Math.hypot(u, v), sx = -u / m, sy = -v / m, side = south ? -1 : 1, fx = sy * side, fy = -sx * side; // f: to the right of the staff, looking outward
  const on = (d, k) => [sx * d + fx * k, sy * d + fy * k], out = [[0, 0, sx, sy]]; let d = 1, n = kt;
  for (; n >= 50; n -= 50) { out.push([...on(d, 0), ...on(d, 0.4)], [...on(d, 0.4), ...on(d - 0.18, 0)]); d -= 0.24; }
  for (; n >= 10; n -= 10) { out.push([...on(d, 0), ...on(d + 0.1, 0.4)]); d -= 0.15; }
  if (n) { if (d === 1) d = 0.85; out.push([...on(d, 0), ...on(d + 0.05, 0.2)]); }
  return out;
}
export function createWinds(globe, sample, color) {
  const g = new THREE.BufferGeometry(), m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color })); m.frustumCulled = false; m.visible = false; globe.scene.add(m);
  let key = '', time = 0;
  const draw = () => {
    if (!m.visible) return; const dist = globe.camera.position.length(), size = 0.06 * Math.max(0.2, Math.min(2.2, dist - 1)), step = dist < 1.5 ? 5 : dist < 2.4 ? 10 : 20, k = `${size.toFixed(3)}|${step}|${Math.round(time / 60)}`; if (k === key) return; key = k;
    const p = [];
    for (let lat = -75; lat <= 80; lat += step) { const n = Math.max(6, Math.round((360 / step) * Math.cos((lat * Math.PI) / 180) * 0.8)); for (let i = 0; i < n; i++) {
      const lon = -180 + (i * 360) / n, c = latLonToXYZ(lat, lon, 1.002), e = latLonToXYZ(0, lon + 90, size), o = latLonToXYZ(lat + 90, lon, size); // east and north here
      for (const [a, b, x, y] of barb(sample('uc', lat, lon, time), sample('vc', lat, lon, time), lat < 0)) for (const [q, r] of [[a, b], [x, y]]) p.push(c[0] + e[0] * q + o[0] * r, c[1] + e[1] * q + o[1] * r, c[2] + e[2] * q + o[2] * r);
    } }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); m.material.color.setHex(color);
  };
  globe.onFrame(draw);
  return { show(on) { m.visible = on; }, set(t) { time = t; } };
}
