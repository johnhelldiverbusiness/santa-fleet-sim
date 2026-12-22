// Range rings and bearing marks round what is selected: three rings on the Earth's surface, a mark every 30 degrees on
// the outer one and a long one to the north. The step follows how near the camera is.
import * as THREE from 'three';
const KM = 6371, R = 1.002, N = 72;
export const stepKm = (dist) => (dist < 1.35 ? 50 : dist < 1.6 ? 100 : dist < 2.2 ? 250 : dist < 3 ? 500 : 1000);
// a point `km` from p (unit vector) on a bearing in radians
export function at(p, km, b, r = R) {
  const pole = Math.abs(p[1]) > 0.9999, k = pole ? [1, 0, 0] : [0, 1, 0], d = k[0] * p[0] + k[1] * p[1], n = k.map((x, i) => x - d * p[i]), l = Math.hypot(...n), u = n.map((x) => x / l);
  const e = [u[1] * p[2] - u[2] * p[1], u[2] * p[0] - u[0] * p[2], u[0] * p[1] - u[1] * p[0]], a = km / KM;
  return p.map((x, i) => r * (x * Math.cos(a) + Math.sin(a) * (u[i] * Math.cos(b) + e[i] * Math.sin(b))));
}
// the search area round a silent jet: one dashed ring, yellow, growing
export function createSearch(scene) {
  const g = new THREE.BufferGeometry(), pos = new Float32Array(N * 6); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffff55 })); m.frustumCulled = false; m.visible = false; scene.add(m);
  return (s) => {
    m.visible = !!s; if (!s) return; const l = Math.hypot(...s.at), c = s.at.map((x) => x / l), T = (2 * Math.PI) / N;
    for (let j = 0; j < N; j++) { pos.set(at(c, s.km, j * T, 1.003), j * 6); pos.set(at(c, s.km, (j + 0.6) * T, 1.003), j * 6 + 3); } g.attributes.position.needsUpdate = true;
  };
}
export function createRings(scene) {
  const g = new THREE.BufferGeometry(), pos = new Float32Array((3 * N + 12) * 6); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x555555 })); m.frustumCulled = false; m.visible = false; scene.add(m); let key = '';
  return {
    hide() { m.visible = false; },
    // returns the ring step and where its label goes
    show(p, dist) {
      const s = stepKm(dist), l = Math.hypot(...p), c = p.map((x) => x / l), k = `${s}|${c.map((x) => x.toFixed(5))}`; m.visible = true;
      if (k !== key) {
        key = k; let i = 0; const seg = (a, b) => { pos.set(a, i); pos.set(b, i + 3); i += 6; }, T = (2 * Math.PI) / N;
        for (let r = 1; r <= 3; r++) for (let j = 0; j < N; j++) seg(at(c, r * s, j * T), at(c, r * s, (j + 1) * T));
        for (let j = 0; j < 12; j++) seg(at(c, (j ? 2.85 : 2.6) * s, (j * Math.PI) / 6), at(c, (j ? 3.15 : 3.4) * s, (j * Math.PI) / 6));
        g.attributes.position.needsUpdate = true;
      }
      return { step: s, label: at(c, 3.4 * s, 0) };
    },
  };
}
