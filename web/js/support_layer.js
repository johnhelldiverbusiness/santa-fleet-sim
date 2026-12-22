// Stage 6 on the globe: E-25 command aircraft with their region circles, RQ-24 scouts on their paths, the Tinsel relay
// network and HH-28 rescue cover. Drawn from the engine result's `support` block (web/js/sim/support.js).
import * as THREE from 'three';
import { latLonToXYZ, inFront } from './geo.js';
import { COLOR } from './theme.js';
import { slerpXYZ } from './routes.js';

const R_KM = 6371.0088;
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
export const SUPPORT_COLORS = COLOR ? { e25: hex('#5555ff'), rq24: hex('#00aaaa'), tinsel: hex('#aaaaaa'), hh28: hex('#ff5555') } : { e25: hex('#aaaaaa'), rq24: hex('#aaaaaa'), tinsel: hex('#555555'), hh28: hex('#aaaaaa') }; // red is kept for a crew down
const ALT = { e25: 1 + 10.7 / R_KM, rq24: 1 + 18 / R_KM, tinsel: 1 + 20 / R_KM, hh28: 1 + 3 / R_KM };

function sprite(shape) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.beginPath();
  if (shape === 'diamond') { x.moveTo(16, 4); x.lineTo(28, 16); x.lineTo(16, 28); x.lineTo(4, 16); x.closePath(); }
  else if (shape === 'triangle') { x.moveTo(16, 4); x.lineTo(29, 27); x.lineTo(3, 27); x.closePath(); }
  else if (shape === 'cross') { x.rect(12, 3, 8, 26); x.rect(3, 12, 26, 8); }
  else if (shape === 'ring') { x.arc(16, 16, 12, 0, Math.PI * 2); x.arc(16, 16, 7, 0, Math.PI * 2, true); }
  else x.arc(16, 16, 10, 0, Math.PI * 2);
  x.fill('evenodd');
  return new THREE.CanvasTexture(c);
}

// points on a small circle of the given ground radius around (lat, lon), at globe radius r
function ring(lat, lon, km, r, n = 64) {
  const c = latLonToXYZ(lat, lon, 1);
  const up = Math.abs(c[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0];
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nz = (p) => { const l = Math.hypot(...p); return p.map((x) => x / l); };
  const e1 = nz(cr(c, up)), e2 = cr(c, e1), ang = km / R_KM;
  const out = [];
  for (let k = 0; k < n; k++) {
    const t = (k / n) * Math.PI * 2;
    const p = [0, 1, 2].map((i) => c[i] * Math.cos(ang) + Math.sin(ang) * (e1[i] * Math.cos(t) + e2[i] * Math.sin(t)));
    out.push(p.map((x) => x * r));
  }
  return out;
}
const ringSegs = (pts) => { const a = []; for (let k = 0; k < pts.length; k++) a.push(...pts[k], ...pts[(k + 1) % pts.length]); return a; };

function points(n, shape, size, color) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(Math.max(1, n) * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const obj = new THREE.Points(geo, inFront(new THREE.PointsMaterial({ size, sizeAttenuation: false, map: sprite(shape), transparent: true, alphaTest: 0.3, color: new THREE.Color(...color) })));
  return { geo, pos, obj };
}
const lines = (arr, color) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr.length ? arr : [0, 0, 0, 0, 0, 0]), 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: new THREE.Color(...color) }));
};

// position along a timed path [[t, lat, lon], ...] (null outside it)
function along(path, t, r) {
  if (!path.length || t < path[0][0] || t > path.at(-1)[0]) return null;
  let lo = 0, hi = path.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (path[m][0] <= t) lo = m; else hi = m; }
  const a = path[lo], b = path[Math.min(hi, path.length - 1)];
  const f = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 0;
  return slerpXYZ(latLonToXYZ(a[1], a[2], 1), latLonToXYZ(b[1], b[2], 1), Math.max(0, Math.min(1, f))).map((x) => x * r);
}

export function createSupportLayer(globe, R) {
  const S = R.support;
  const added = [];
  const add = (o) => { globe.scene.add(o); added.push(o); return o; };
  const groups = { e25: [], rq24: [], tinsel: [], hh28: [] };
  const vis = { e25: true, rq24: true, tinsel: false, hh28: false };
  if (!S) return { update() {}, setVisible() {}, pick: () => null, dispose() {}, groups, vis, items: {} };
  const B = R.bases;

  // E-25: timed path = transit out, on-station track, transit home
  const e25 = S.e25.sorties.map((so, i) => {
    const b0 = B[so.dep_base], b1 = B[so.arr_base];
    const path = [[so.t_dep, b0.lat, b0.lon], ...so.path.map((p, k) => (k === 0 ? [so.on0, p[1], p[2]] : p)), [so.on1, so.path.at(-1)[1], so.path.at(-1)[2]], [so.t_arr, b1.lat, b1.lon]];
    path.sort((a, b) => a[0] - b[0]);
    return { kind: 'e25', id: i + 1, ac: so.ac, so, path };
  });
  const e25Pts = points(e25.length, 'triangle', 6, SUPPORT_COLORS.e25);
  add(e25Pts.obj); groups.e25.push(e25Pts.obj);
  const ringN = 48, maxRings = Math.max(1, S.e25.peak_on_station + 8);
  const e25RingGeo = new THREE.BufferGeometry();
  const e25RingPos = new Float32Array(maxRings * ringN * 2 * 3);
  e25RingGeo.setAttribute('position', new THREE.BufferAttribute(e25RingPos, 3));
  const e25Rings = add(new THREE.LineSegments(e25RingGeo, new THREE.LineBasicMaterial({ color: COLOR ? 0x5555ff : 0x555555 })));
  groups.e25.push(e25Rings);

  // RQ-24 drones and their faint paths
  const rq = S.rq24.paths.map((d) => ({ kind: 'rq24', ...d }));
  const rqPts = points(rq.length, 'diamond', 4, SUPPORT_COLORS.rq24);
  add(rqPts.obj); groups.rq24.push(rqPts.obj);
  const rqLine = [];
  for (const d of rq) for (let k = 0; k + 1 < d.path.length; k++) {
    rqLine.push(...latLonToXYZ(d.path[k][1], d.path[k][2], ALT.rq24), ...latLonToXYZ(d.path[k + 1][1], d.path[k + 1][2], ALT.rq24));
  }
  const rqPath = add(lines(rqLine, COLOR ? SUPPORT_COLORS.rq24 : hex('#555555'))); groups.rq24.push(rqPath);

  // Tinsel relays (static) and their link circles
  const tin = S.tinsel.sites.map(([lat, lon], i) => ({ kind: 'tinsel', id: i + 1, lat, lon }));
  const tinPts = points(tin.length, 'dot', 3, SUPPORT_COLORS.tinsel);
  tin.forEach((p, i) => tinPts.pos.set(latLonToXYZ(p.lat, p.lon, ALT.tinsel), i * 3));
  tinPts.geo.attributes.position.needsUpdate = true; tinPts.geo.computeBoundingSphere();
  add(tinPts.obj); groups.tinsel.push(tinPts.obj);
  const tinRing = [];
  for (const p of tin) tinRing.push(...ringSegs(ring(p.lat, p.lon, S.tinsel.radius_km, ALT.tinsel, 32)));
  groups.tinsel.push(add(lines(tinRing, COLOR ? SUPPORT_COLORS.tinsel : hex('#555555'))));

  // HH-28 rescue sites, airborne alert orbits, and their reach
  const hh = [...S.hh28.sites.map((s, i) => ({ kind: 'hh28', id: i + 1, ...s, orbit: false })),
    ...S.hh28.orbits.map((o, i) => ({ kind: 'hh28', id: S.hh28.sites.length + i + 1, ...o, orbit: true, name: `Airborne alert orbit ${i + 1}` }))];
  const hhPts = points(hh.length, 'cross', 4, SUPPORT_COLORS.hh28);
  hh.forEach((p, i) => hhPts.pos.set(latLonToXYZ(p.lat, p.lon, ALT.hh28), i * 3));
  hhPts.geo.attributes.position.needsUpdate = true; hhPts.geo.computeBoundingSphere();
  add(hhPts.obj); groups.hh28.push(hhPts.obj);
  const hhRing = [];
  for (const p of hh) hhRing.push(...ringSegs(ring(p.lat, p.lon, S.hh28.reach_km, ALT.hh28, 64)));
  groups.hh28.push(add(lines(hhRing, COLOR ? SUPPORT_COLORS.hh28 : hex('#555555'))));

  // tonight's rescues: the HH-28 on its way, always shown
  const resc = (R.rescues || []).map((r) => ({ kind: 'rescue', r, path: [[r.t_launch, r.from_lat, r.from_lon], [r.t_scene, r.at_lat, r.at_lon], [r.t_pickup, r.at_lat, r.at_lon], [r.t_home, B[r.home_base].lat, B[r.home_base].lon]] }));
  const rsPts = points(resc.length, 'cross', 8, hex('#ff5555')); add(rsPts.obj);
  const crash = points(resc.length, 'ring', 8, hex('#ff5555')); add(crash.obj);

  const state = { e25: 0, rq24: 0 };
  function update(t) {
    let nOn = 0, nAir = 0, ringK = 0;
    e25.forEach((e, k) => {
      const p = along(e.path, t, ALT.e25);
      if (!p) { e25Pts.pos.fill(0, k * 3, k * 3 + 3); return; }
      e25Pts.pos.set(p, k * 3); nAir++;
      if (t >= e.so.on0 && t <= e.so.on1) {
        nOn++;
        if (ringK < maxRings) {
          const lat = Math.asin(p[1] / Math.hypot(...p)) * 180 / Math.PI;
          const lon = Math.atan2(-p[2], p[0]) * 180 / Math.PI;
          const segs = ringSegs(ring(lat, lon, S.e25.radius_km, ALT.e25, ringN));
          e25RingPos.set(segs, ringK * ringN * 6); ringK++;
        }
      }
    });
    e25RingPos.fill(0, ringK * ringN * 6);
    rq.forEach((d, k) => {
      const p = along(d.path, t, ALT.rq24);
      if (p) rqPts.pos.set(p, k * 3); else rqPts.pos.fill(0, k * 3, k * 3 + 3);
    });
    resc.forEach((e, k) => {
      const p = along(e.path, t, ALT.hh28), down = t >= e.r.t && t < e.r.t_pickup;
      if (p) rsPts.pos.set(p, k * 3); else rsPts.pos.fill(0, k * 3, k * 3 + 3);
      if (down) crash.pos.set(latLonToXYZ(e.r.at_lat, e.r.at_lon, ALT.hh28), k * 3); else crash.pos.fill(0, k * 3, k * 3 + 3);
    });
    state.e25 = nOn; state.e25Air = nAir;
    state.rq24 = rq.filter((d) => t >= d.launch && t <= d.land).length;
    for (const L of [e25Pts, rqPts, rsPts, crash]) { L.geo.attributes.position.needsUpdate = true; L.geo.computeBoundingSphere(); }
    e25RingGeo.attributes.position.needsUpdate = true; e25RingGeo.computeBoundingSphere();
    return state;
  }

  function pick(clientX, clientY) {
    const r = globe.renderer.domElement.getBoundingClientRect();
    const camDir = globe.camera.position.clone().normalize();
    let best = null, bestD = 10;
    const test = (arr, pos, on) => {
      if (!on) return;
      arr.forEach((obj, k) => {
        const p = new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
        if (p.lengthSq() < 0.5 || p.clone().normalize().dot(camDir) < 0.05) return;
        p.project(globe.camera);
        const d = Math.hypot(r.left + ((p.x + 1) / 2) * r.width - clientX, r.top + ((1 - p.y) / 2) * r.height - clientY);
        if (d < bestD) { bestD = d; best = { kind: obj.kind, obj }; }
      });
    };
    test(e25, e25Pts.pos, vis.e25);
    test(rq, rqPts.pos, vis.rq24);
    test(hh, hhPts.pos, vis.hh28);
    test(tin, tinPts.pos, vis.tinsel);
    return best;
  }

  function setVisible(name, on) {
    if (!(name in groups)) return;
    vis[name] = on;
    for (const o of groups[name]) o.visible = on;
  }
  for (const k of Object.keys(groups)) setVisible(k, vis[k]);

  return {
    update, pick, setVisible, vis, groups, items: { e25, rq, tin, hh }, positions: { e25: e25Pts.pos, rq24: rqPts.pos, hh28: hhPts.pos, tinsel: tinPts.pos, rescue: rsPts.pos },
    dispose() { for (const o of added) { globe.scene.remove(o); o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); } },
  };
}
