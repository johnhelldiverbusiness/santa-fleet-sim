// Low-poly models of every aircraft, people, reindeer and the original sleigh, all in metres.
// Axes: +x forward (nose), +y up, +z to the left wing. Each model is built at its real size and proportions and then
// fitted exactly to its length, span and height from scenario.json (viewer.*), with the wheels on y = 0.
// Visual pass: every part has a job. Stealth rules on the covert types: faceted bodies with edges aligned to a few
// directions, no round inlets in view, no antennas, lights that only show in infrared (night-vision goggles).
// Low-vis grey markings (snowflake roundel, tail code NP, fleet number); candy-cane stripes only under UV goggles.
import * as THREE from 'three';

const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.75, metalness: 0.1, ...o });
const M = {
  black: () => mat(0x15171c, { roughness: 0.5 }), // SR-72S radar-absorbent skin
  ceramic: () => mat(0x6f747c, { roughness: 0.9 }), // hot leading edges and nose
  midnight: () => mat(0x141a2b, { roughness: 0.6 }), // KC-25 / E-25 coating, matte midnight blue-black
  darkgrey: () => mat(0x3a3f47),
  grey: () => mat(0x8d949e),
  light: () => mat(0xbfc5cd),
  white: () => mat(0xeef0f3),
  dark: () => mat(0x202328),
  cavity: () => mat(0x050607, { roughness: 1 }),
  glass: () => mat(0x10202e, { roughness: 0.15, metalness: 0.6 }),
  red: () => mat(0xc8102e),
  candy: () => mat(0xff2438, { emissive: 0xff2438, emissiveIntensity: 0.9 }),
  candyWhite: () => mat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.7 }),
  hivis: () => mat(0xff6a00, { emissive: 0x401a00 }),
  green: () => mat(0x1f7a3a),
  solar: () => mat(0x15224a, { roughness: 0.3, metalness: 0.5 }),
  fur: () => mat(0x7a5536),
  antler: () => mat(0xd9c7a3),
  skin: () => mat(0xe0b394),
  wood: () => mat(0x7b1e1e, { roughness: 0.6 }),
  gold: () => mat(0xc9a227, { metalness: 0.7, roughness: 0.35 }),
  rotor: () => mat(0x30343a, { transparent: true, opacity: 0.9 }),
  disc: () => mat(0x9aa4ad, { transparent: true, opacity: 0.16, depthWrite: false }),
  ir: () => mat(0x220808, { emissive: 0xff3030, emissiveIntensity: 0 }), // invisible to the eye; NVG turns it up
};

// ------------------------------------------------------------------------------------------------ geometry helpers
// a flat planform in the x-z plane (points [x, z]) with thickness t, centred on y
function plate(points, t, material, y = 0) {
  const s = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
  g.rotateX(Math.PI / 2); // shape x-y -> x-z; extrusion goes to -y
  g.translate(0, y + t / 2, 0);
  return new THREE.Mesh(g, material);
}
// an upright plate: profile points [x, up] stood on end at side position z, leaning `cant` rad
function fin(points, t, material, { y = 0, z = 0, cant = 0 } = {}) {
  const f = plate(points, t, material);
  f.rotation.x = -Math.PI / 2 + cant;
  f.position.set(0, y, z);
  return f;
}
const mirror = (half) => [...half, ...half.slice().reverse().map(([x, z]) => [x, -z])];
// a faceted body: rings of [z, y] points (same count each) at stations x, joined by flat quads, ends capped
function loft(stations, material) {
  const pos = [], idx = [];
  const n = stations[0].ring.length;
  stations.forEach(({ x, ring }) => ring.forEach(([z, y]) => pos.push(x, y, z)));
  for (let s = 0; s + 1 < stations.length; s++) {
    for (let i = 0; i < n; i++) {
      const a = s * n + i, b = s * n + ((i + 1) % n), c = (s + 1) * n + i, d = (s + 1) * n + ((i + 1) % n);
      idx.push(a, c, b, b, c, d);
    }
  }
  const cap = (s, flip) => {
    const c = pos.length / 3, st = stations[s];
    const cy = st.ring.reduce((q, p) => q + p[1], 0) / n, cz = st.ring.reduce((q, p) => q + p[0], 0) / n;
    pos.push(st.x, cy, cz);
    for (let i = 0; i < n; i++) { const a = s * n + i, b = s * n + ((i + 1) % n); if (flip) idx.push(c, a, b); else idx.push(c, b, a); }
  };
  cap(0, false); cap(stations.length - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, material);
}
const lofted = (rows, ringOf, material) => loft(rows.map(([x, ...r]) => ({ x, ring: ringOf(...r) })), material);
// a stealth cross-section: flat belly, sharp chines at the sides, faceted top. w half-width, up/down about y
const chineRing = (w, up, down, y = 0) => [[0, y + up], [w * 0.55, y + up * 0.8], [w, y], [w * 0.62, y - down], [-w * 0.62, y - down], [-w, y], [-w * 0.55, y + up * 0.8]];
// a rounder (non-stealth) section: octagon of half-width w and half-height h centred at y
const octRing = (w, h, y = 0) => Array.from({ length: 8 }, (_, i) => { const a = (i / 8) * Math.PI * 2 + Math.PI / 8; return [w * Math.sin(a), y + h * Math.cos(a)]; });
const oct = (w, up, dn, y) => octRing(w, (up + dn) / 2, y + (up - dn) / 2);
function body(profile, material, { y = 0, z = 0, sx = 1, sy = 1, seg = 10 } = {}) {
  const pts = profile.map(([x, r]) => new THREE.Vector2(Math.max(r, 1e-3), x));
  const g = new THREE.LatheGeometry(pts, seg);
  g.rotateZ(-Math.PI / 2);
  g.scale(1, sy, sx);
  g.translate(0, y, z);
  return new THREE.Mesh(g, material);
}
function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  return m;
}
function cyl(r0, r1, len, material, seg = 8) { return new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, seg), material); }
function strut(a, b, r, material, seg = 6) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const m = cyl(r, r, d.length(), material, seg);
  m.position.copy(A).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}
function wheel(x, z, r, material, legTop, n = 1) {
  const g = new THREE.Group();
  for (let k = 0; k < n; k++) {
    const w = cyl(r, r, r * 0.7, material, 10); w.rotation.x = -Math.PI / 2;
    w.position.set(x + (k - (n - 1) / 2) * r * 2.3, r, z); g.add(w);
  }
  g.add(strut([x, r, z], [x, legTop, z], r * 0.22, material));
  return g;
}
const ellipsoid = (rx, ry, rz, material, x = 0, y = 0, z = 0, ws = 14, hs = 8) => {
  const g = new THREE.SphereGeometry(1, ws, hs); g.scale(rx, ry, rz);
  const m = new THREE.Mesh(g, material); m.position.set(x, y, z); return m;
};
const tag = (o, k, v = true) => { o.userData[k] = v; return o; };
const irLight = (x, y, z, r = 0.12) => tag(ellipsoid(r, r, r, M.ir(), x, y, z, 8, 6), 'ir');

// decals: canvas textures on thin planes (skipped where there is no DOM, e.g. the Node tests; never counted in the fit)
const hasDOM = typeof document !== 'undefined';
function decal(draw, w, h, px = 256) {
  if (!hasDOM) return null;
  const c = document.createElement('canvas'); c.width = px; c.height = Math.max(8, Math.round((px * h) / w));
  draw(c.getContext('2d'), c.width, c.height);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide }));
  return tag(m, 'noFit');
}
const LOWVIS = 'rgba(128,136,146,0.9)';
function snowflake(x, w, h) { // low-vis roundel: a thin ring around a six-arm snowflake
  const r = Math.min(w, h) / 2 - 2; x.translate(w / 2, h / 2); x.strokeStyle = LOWVIS; x.lineCap = 'round';
  x.lineWidth = r * 0.07; x.beginPath(); x.arc(0, 0, r * 0.95, 0, Math.PI * 2); x.stroke();
  x.lineWidth = r * 0.09;
  for (let k = 0; k < 6; k++) {
    x.save(); x.rotate((k * Math.PI) / 3); x.beginPath(); x.moveTo(0, 0); x.lineTo(0, -r * 0.75);
    x.moveTo(0, -r * 0.45); x.lineTo(r * 0.18, -r * 0.62); x.moveTo(0, -r * 0.45); x.lineTo(-r * 0.18, -r * 0.62); x.stroke(); x.restore();
  }
}
const textDecal = (text, w, h) => decal((x, W, H) => { x.fillStyle = LOWVIS; x.font = `bold ${Math.round(H * 0.8)}px "Arial Narrow", Arial, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, W / 2, H / 2 + H * 0.04); }, w, h);
function onTop(G, d, x, y, z, rotZ = 0) { if (!d) return; d.rotation.set(-Math.PI / 2, 0, rotZ); d.position.set(x, y, z); G.add(d); }
function onSide(G, d, x, y, z, sgn, tilt = 0) { if (!d) return; d.rotation.set(tilt, sgn > 0 ? 0 : Math.PI, 0); d.position.set(x, y, z); G.add(d); }
// roundels [x, y, z, size] on top; tails [x, y, z, side, letterHeight, tilt] get "NP" over the fleet number
function markings(G, { roundels = [], tails = [], number = '' }) {
  for (const [x, y, z, s] of roundels) onTop(G, decal(snowflake, s, s), x, y, z);
  for (const [x, y, z, sgn, h, tilt] of tails) {
    onSide(G, textDecal('NP', h * 1.3, h), x, y + h * 0.55, z, sgn, tilt);
    if (number) onSide(G, textDecal(number, h * 1.6, h * 0.55), x, y - h * 0.15, z, sgn, tilt);
  }
}
// UV-only candy-cane stripes: alternating red/white bands from a to b, hidden unless UV goggles are on
function candyStripe(G, a, b, width, n = 14, lift = 0.03) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length() / n;
  const g = new THREE.Group(); g.name = 'uv'; g.visible = false; tag(g, 'noFit'); tag(g, 'uv');
  for (let i = 0; i < n; i++) {
    const s = box(L, 0.02, width, i % 2 ? M.candyWhite() : M.candy());
    s.position.copy(A).addScaledVector(d, (i + 0.5) / n); s.position.y += lift;
    s.rotation.y = -Math.atan2(d.z, d.x); s.rotation.z = Math.atan2(d.y, Math.hypot(d.x, d.z));
    g.add(s);
  }
  G.add(g);
}

// ------------------------------------------------------------------------------------------------ SR-72S
function sr72s(d, num = '101') {
  const G = new THREE.Group(), k = M.black(), c = M.ceramic(), y = 2.1, s = d.S / 2;
  // fuselage: chined, flat-bottomed; the nose cap in grey ceramic
  G.add(lofted([[-16.5, 0.9, 0.5, 0.45, y], [-12, 1.5, 0.7, 0.55, y], [-4, 1.7, 0.9, 0.6, y], [4, 1.5, 0.95, 0.55, y], [9, 1.1, 0.95, 0.45, y], [11.5, 0.75, 0.6, 0.35, y]], chineRing, k));
  G.add(lofted([[11.5, 0.75, 0.6, 0.35, y], [14.5, 0.35, 0.25, 0.15, y], [16.5, 0.03, 0.02, 0.02, y]], chineRing, c));
  // cranked delta: chine strake into an inner delta, then a shallower outer panel
  G.add(plate(mirror([[12, 0.6], [2, 2.6], [-6, 5.4], [-12.5, s], [-15.6, s], [-16, 1.0]]), 0.28, k, y - 0.05));
  for (const sg of [1, -1]) { // grey ceramic leading edges (hottest at Mach 6)
    G.add(plate([[12, 0.6 * sg], [2, 2.6 * sg], [-6, 5.4 * sg], [-12.5, s * sg], [-12.9, (s - 0.25) * sg], [-6.3, 5.0 * sg], [1.7, 2.25 * sg], [11.6, 0.45 * sg]], 0.3, c, y - 0.05));
  }
  // two inward-canted tails, set in from the wing edges
  for (const sg of [1, -1]) G.add(fin([[-11.6, 0], [-16.2, 0], [-16.6, 3.45], [-14.6, 3.45]], 0.14, k, { y: y + 0.1, z: 3.4 * sg, cant: -0.4 * sg }));
  // shared wide belly inlet (rectangular, no round inlets) with a movable ramp; the TBCC engines sit behind it
  G.add(lofted([[3, 1.5, 0.05, 0.6, y - 0.55], [-1, 1.6, 0.05, 0.75, y - 0.55], [-11, 1.6, 0.05, 0.75, y - 0.55], [-16.3, 1.4, 0.05, 0.6, y - 0.55]], chineRing, k));
  G.add(box(0.15, 0.55, 2.7, M.cavity(), 3.0, y - 1.0, 0)); // the dark inlet mouth
  const ramp = box(2.6, 0.08, 2.6, M.darkgrey(), 1.8, y - 0.85, 0); ramp.name = 'inletRamp'; ramp.rotation.z = -0.08; G.add(ramp);
  G.add(box(0.2, 0.55, 2.8, M.cavity(), -16.35, y - 0.95, 0)); // flattened combined exhaust
  // tandem crew of two: small flush windows only
  for (const xw of [9.8, 8.3]) for (const sg of [1, -1]) { const w = box(0.9, 0.05, 0.32, M.glass(), xw, y + 0.82, 0.32 * sg); w.rotation.x = 0.35 * sg; G.add(w); }
  // refuelling receptacle on top, with a sliding cover
  G.add(box(0.9, 0.06, 0.55, M.cavity(), 5.2, y + 0.93, 0));
  const cover = box(1.0, 0.06, 0.6, M.black(), 5.2, y + 0.97, 0); cover.name = 'receptacleCover'; G.add(cover);
  const rec = new THREE.Object3D(); rec.name = 'receptacle'; rec.position.set(5.2, y + 1.0, 0); G.add(rec);
  // belly sack bay: two small doors (the shoebox gliders drop from here)
  for (const sg of [1, -1]) { const dr = box(3.2, 0.06, 0.7, M.darkgrey(), -4.5, y - 1.33, 0.38 * sg); dr.name = `bayDoor${sg}`; G.add(dr); }
  for (const [x, z] of [[10, 0], [-4.5, 2.8], [-4.5, -2.8]]) G.add(wheel(x, z, 0.45, M.dark(), y - 0.6));
  G.add(irLight(-15, y, s - 0.2), irLight(-15, y, -(s - 0.2)), irLight(-16.4, y + 3.3, 0));
  markings(G, { roundels: [[-9, y + 0.12, 5.5, 2.2], [-9, y + 0.12, -5.5, 2.2]], tails: [[-15.2, y + 1.2, 3.4 + 0.45, 1, 0.8, -0.4], [-15.2, y + 1.2, -3.4 - 0.45, -1, 0.8, 0.4]], number: num });
  candyStripe(G, [-14, y + 0.95, 0], [10.5, y + 0.95, 0], 0.35, 22);
  for (const sg of [1, -1]) candyStripe(G, [11.6, y + 0.12, 0.5 * sg], [-12.6, y + 0.12, (s - 0.2) * sg], 0.3, 18);
  return G;
}
export function setReceptacle(sr, open) { const c = sr.getObjectByName('receptacleCover'); if (c) c.position.x = 5.2 + (open ? -1.05 : 0); }
export function setBayDoors(sr, open) { for (const sg of [1, -1]) { const dr = sr.getObjectByName(`bayDoor${sg}`); if (dr) dr.rotation.x = open ? 1.2 * sg : 0; } }

// the shoebox glider (presents ride down in it from 24 km), with fold-out wings
export function buildGlider(open = true) {
  const G = new THREE.Group();
  G.add(box(0.6, 0.25, 0.35, M.white(), 0, 0.125, 0));
  G.add(box(0.62, 0.05, 0.37, M.red(), 0, 0.27, 0));
  if (open) G.add(plate(mirror([[0.1, 0.17], [0.05, 0.75], [-0.12, 0.75], [-0.15, 0.17]]), 0.015, M.light(), 0.22));
  G.add(fin([[-0.22, 0], [-0.3, 0], [-0.33, 0.15], [-0.27, 0.15]], 0.01, M.light(), { y: 0.26 }));
  G.userData.type = 'glider';
  return G;
}

// ------------------------------------------------------------------------------------------------ flying wings
// sawtooth trailing edge: every segment parallel to one of the two leading edges (sweep k = tan sweep)
function sawPlanform(L, s, sweepDeg, tipChord) {
  const k = Math.tan((sweepDeg * Math.PI) / 180), x0 = L / 2, xt = -L / 2, tipX = x0 - s * k;
  const pts = [[x0, 0], [tipX, s], [tipX - tipChord, s]];
  let x = tipX - tipChord, z = s, dir = +1;
  const seg = s / 3.2;
  while (z > 1e-6) {
    let dz = Math.min(seg, z), nx = x + dir * k * dz;
    if (dir < 0 && nx < xt) { dz = (x - xt) / k; nx = xt; }
    z -= dz; x = nx;
    pts.push([x, Math.max(0, z)]);
    dir = -dir;
  }
  return pts;
}
// thick centre section blending into the wing: a faceted loft over the middle `bodyW` of the span
function wingBody(G, L, S, h, y, material, bodyW = 0.22) {
  const w = (bodyW * S) / 2, x0 = L / 2;
  G.add(lofted([[x0 - 0.02 * L, 0.2, 0.05, 0.05, y], [x0 - 0.12 * L, w * 0.75, h * 0.8, h * 0.3, y], [x0 - 0.35 * L, w, h, h * 0.35, y],
    [x0 - 0.65 * L, w * 0.9, h * 0.75, h * 0.3, y], [x0 - 0.92 * L, w * 0.45, h * 0.3, 0.15, y], [x0 - L, w * 0.2, 0.1, 0.08, y]], chineRing, material));
}
function kc25(d, num = '01') {
  const G = new THREE.Group(), m = M.midnight(), L = d.L, s = d.S / 2, y = 2.6, x0 = L / 2;
  const half = sawPlanform(L, s, 35, 2.4);
  G.add(plate(mirror(half), 0.55, m, y));
  wingBody(G, L, d.S, 2.7, y + 0.2, m);
  // four buried turbofans: S-shaped inlets on top near the leading edge, flattened exhausts in channels aft
  for (const z of [-6.2, -3.4, 3.4, 6.2]) {
    const xi = x0 - 0.18 * L - Math.abs(z) * 0.7, yy = y + 0.9;
    G.add(lofted([[xi + 1.5, 0.9, 0.05, 0.05, yy], [xi, 0.9, 0.55, 0.05, yy], [xi - 6, 0.85, 0.65, 0.05, yy], [xi - 11, 0.9, 0.3, 0.05, yy]], (w, u, dn, Y) => chineRing(w, u, dn, Y).map(([zz, yv]) => [zz + z, yv]), m));
    const mouth = box(0.12, 0.35, 1.6, M.cavity(), xi + 0.05, y + 1.2, z); mouth.rotation.y = z > 0 ? -0.6 : 0.6; G.add(mouth); // swept slot
    G.add(box(2.2, 0.06, 1.7, M.cavity(), xi - 12, y + 0.92, z)); // exhaust channel
  }
  // split drag rudders at the tips (open = yaw without a fin)
  for (const sg of [1, -1]) {
    const tx = half[1][0] - 1.6, zz = (s - 1.1) * sg;
    const up = box(1.5, 0.05, 1.8, m, tx, y + 0.32, zz); up.name = `dragUp${sg}`; G.add(up);
    const dn = box(1.5, 0.05, 1.8, m, tx, y - 0.32, zz); dn.name = `dragDn${sg}`; G.add(dn);
  }
  // small faceted windshield (crew 3; no boom-operator window: the boom is flown by camera)
  for (const sg of [1, -1]) { const w = box(0.9, 0.05, 0.6, M.glass(), x0 - 2.6, y + 1.55, 0.45 * sg); w.rotation.x = 0.5 * sg; w.rotation.z = -0.35; G.add(w); }
  // boom bay on the centreline aft, with doors; the boom stows inside and swings down and back
  const bayX = -0.25 * L;
  for (const sg of [1, -1]) { const dr = box(5.5, 0.05, 0.55, m, bayX - 2.5, y - 0.66, 0.29 * sg); dr.name = `boomDoor${sg}`; G.add(dr); }
  const pivot = new THREE.Vector3(bayX, y - 0.5, 0);
  const boom = new THREE.Group(); boom.position.copy(pivot);
  const tube = cyl(0.26, 0.18, 1, M.darkgrey(), 6); tube.name = 'tube'; boom.add(tube);
  const vanes = plate(mirror([[0, 0], [-0.8, 1.5], [-1.3, 1.5], [-1.1, 0]]), 0.07, M.darkgrey()); vanes.name = 'vanes'; boom.add(vanes);
  const tip = ellipsoid(0.2, 0.2, 0.2, M.ir()); tip.name = 'beacon'; tag(tip, 'ir'); boom.add(tip); // the IR "Rudolph" beacon
  boom.userData.noFit = true; boom.userData.boomPart = true;
  G.add(boom);
  G.userData.boom = boom; G.userData.boomPivot = pivot;
  for (const [x, z, n] of [[0.3 * L, 0, 1], [-0.06 * L, 0.1 * d.S, 2], [-0.06 * L, -0.1 * d.S, 2]]) G.add(wheel(x, z, 0.6, M.dark(), y - 0.25, n));
  G.add(irLight(half[1][0] - 0.4, y, s - 0.3), irLight(half[1][0] - 0.4, y, -(s - 0.3)));
  markings(G, { roundels: [[-2, y + 0.3, 16, 3.5], [-2, y + 0.3, -16, 3.5]] });
  onTop(G, textDecal(`NP ${num}`, 4.4, 1.3), -3, y + 0.32, 9.5, Math.PI / 2);
  for (const sg of [1, -1]) candyStripe(G, [x0 - 0.4, y + 0.3, 0.3 * sg], [half[1][0], y + 0.3, (s - 0.3) * sg], 0.5, 22);
  setBoom(G, 0, 8);
  return G;
}
// point the boom at `angleDeg` below the tail with length `len` m; at 0° it is stowed in its bay with the doors shut
export function setBoom(kc, angleDeg, len) {
  const boom = kc.userData.boom, a = (angleDeg * Math.PI) / 180;
  const tube = boom.getObjectByName('tube'), vanes = boom.getObjectByName('vanes'), tip = boom.getObjectByName('beacon');
  const dir = new THREE.Vector3(-Math.cos(a), -Math.sin(a), 0);
  tube.scale.set(1, len, 1);
  tube.position.copy(dir).multiplyScalar(len / 2);
  tube.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  vanes.position.copy(dir).multiplyScalar(len * 0.25);
  vanes.rotation.z = -a;
  tip.position.copy(dir).multiplyScalar(len);
  for (const sg of [1, -1]) { const dr = kc.getObjectByName(`boomDoor${sg}`); if (dr) dr.rotation.x = angleDeg > 1 ? 1.3 * sg : 0; }
  kc.userData.boomTip = () => tip.getWorldPosition(new THREE.Vector3());
}

function e25(d) {
  const G = new THREE.Group(), m = M.midnight(), L = d.L, s = d.S / 2, y = 2.2, x0 = L / 2;
  const tipX = x0 - s * Math.tan((33 * Math.PI) / 180);
  G.add(plate(mirror([[x0, 0], [tipX, s], [tipX - 1.8, s], [-L * 0.3, 0.42 * s], [-L / 2, 0]]), 0.5, m, y));
  wingBody(G, L, d.S, 2.3, y + 0.2, m, 0.3); // thick centre: a cabin for 8 elves
  // conformal radar panels on the leading edges and the belly (flat, faceted)
  for (const sg of [1, -1]) G.add(plate([[x0 - 1.5, 1.2 * sg], [tipX + 1.2, (s - 2) * sg], [tipX + 0.4, (s - 2.2) * sg], [x0 - 2.6, 1.3 * sg]], 0.56, M.darkgrey(), y + 0.01));
  G.add(plate(mirror([[x0 - 4, 0], [x0 - 6, 2.4], [x0 - 12, 2.4], [x0 - 13, 0]]), 0.06, M.darkgrey(), y - 0.42));
  for (const z of [-3, 3]) { // two buried engines: top inlets, flat exhausts
    const yy = y + 0.85;
    G.add(lofted([[x0 - 5, 0.8, 0.05, 0.05, yy], [x0 - 6.5, 0.8, 0.5, 0.05, yy], [x0 - 12, 0.75, 0.55, 0.05, yy], [x0 - 16, 0.8, 0.25, 0.05, yy]], (w, u, dn, Y) => chineRing(w, u, dn, Y).map(([zz, yv]) => [zz + z, yv]), m));
    G.add(box(0.12, 0.3, 1.4, M.cavity(), x0 - 5, y + 1.05, z));
    G.add(box(1.8, 0.06, 1.5, M.cavity(), x0 - 17, y + 0.88, z));
  }
  for (const sg of [1, -1]) { const w = box(0.8, 0.05, 0.55, M.glass(), x0 - 2.4, y + 1.6, 0.4 * sg); w.rotation.x = 0.5 * sg; w.rotation.z = -0.35; G.add(w); }
  G.add(box(0.8, 0.05, 0.5, M.cavity(), x0 - 4.2, y + 2.05, 0)); // refuel receptacle
  const rec = new THREE.Object3D(); rec.name = 'receptacle'; rec.position.set(x0 - 4.2, y + 2.1, 0); G.add(rec);
  for (const [x, z] of [[0.28 * L, 0], [-0.08 * L, 0.12 * d.S], [-0.08 * L, -0.12 * d.S]]) G.add(wheel(x, z, 0.55, M.dark(), y - 0.3, x > 0 ? 1 : 2));
  G.add(irLight(tipX - 0.6, y, s - 0.3), irLight(tipX - 0.6, y, -(s - 0.3)));
  markings(G, { roundels: [[-2, y + 0.3, 12, 3], [-2, y + 0.3, -12, 3]] });
  for (const sg of [1, -1]) candyStripe(G, [x0 - 0.4, y + 0.3, 0.3 * sg], [tipX, y + 0.3, (s - 0.3) * sg], 0.45, 18);
  return G;
}

// ------------------------------------------------------------------------------------------------ RQ-24 Snowglobe
function rq24(d) {
  const G = new THREE.Group(), y = 2.3, m = M.light(), s = d.S / 2, x0 = d.L / 2;
  G.add(body([[-x0, 0.12], [-5, 0.42], [1, 0.62], [4.6, 0.85], [6.4, 0.7], [x0, 0.05]], m, { y, sy: 0.92 })); // radome nose
  G.add(ellipsoid(0.08, 0.08, 0.08, M.glass(), x0 - 0.25, y + 0.35, 0)); // laser wind sensor window
  G.add(plate(mirror([[1.1, 0], [0.85, s - 0.4], [-0.15, s - 0.4], [-0.6, 0]]), 0.2, m, y + 0.4)); // long, thin, straight wing
  G.add(body([[-5.6, 0.42], [-4.2, 0.6], [-1.6, 0.6], [-0.9, 0.48]], m, { y: y + 0.95 })); // engine on top, aft
  G.add(box(0.1, 0.5, 0.5, M.cavity(), -0.92, y + 0.95, 0));
  for (const sg of [1, -1]) G.add(fin([[-5.2, 0], [-6.6, 0], [-7.2, 3.0], [-6.5, 3.0]], 0.1, m, { y: y + 0.4, cant: (Math.PI / 2 - 0.65) * sg })); // V-tail
  for (const sg of [1, -1]) {
    G.add(box(1.1, 0.18, 0.4, m, 0.2, y + 0.4, (s - 0.2) * sg)); // tip pods
    G.add(strut([0.7, y + 0.4, (s - 0.2) * sg], [1.9, y + 0.4, (s - 0.2) * sg], 0.04, M.dark())); // wingtip air-data probes
  }
  for (const [x, z] of [[4.5, 0], [-0.5, 1.3], [-0.5, -1.3]]) G.add(wheel(x, z, 0.33, M.dark(), y - 0.4));
  G.add(irLight(0.4, y + 0.4, s - 0.2), irLight(0.4, y + 0.4, -(s - 0.2)));
  markings(G, { roundels: [[-0.2, y + 0.52, 12, 1.0], [-0.2, y + 0.52, -12, 1.0]] });
  candyStripe(G, [-6.5, y + 0.6, 0], [5.5, y + 0.85, 0], 0.25, 14);
  return G;
}

// ------------------------------------------------------------------------------------------------ Tinsel solar relay
const PANELS = 5;
function tinsel(d) {
  const G = new THREE.Group(), y = 0.85, s = d.S / 2, pw = s / PANELS;
  const prop = (z) => {
    const hub = new THREE.Group(); hub.position.set(0.62, 0, z); hub.name = 'prop';
    hub.add(box(0.18, 0.12, 0.12, M.grey()));
    const blade = box(0.03, 0.9, 0.12, M.dark()); blade.position.x = 0.1; hub.add(blade);
    return hub;
  };
  // the flexible wing: no body, five hinged panels each side (setFlex bends it), 4 props a side on the leading edge
  for (const sg of [1, -1]) {
    let parent = G;
    for (let i = 0; i < PANELS; i++) {
      const hinge = new THREE.Group(); hinge.name = `flex${sg}_${i}`;
      hinge.position.set(0, i === 0 ? y + 0.2 : 0, i === 0 ? 0 : pw * sg);
      hinge.add(plate([[0.5, 0], [0.5, pw * sg], [-0.5, pw * sg], [-0.5, 0]], 0.06, M.white()));
      hinge.add(plate([[0.42, 0.05 * sg], [0.42, (pw - 0.05) * sg], [-0.35, (pw - 0.05) * sg], [-0.35, 0.05 * sg]], 0.015, M.solar(), 0.04)); // solar cells
      if (i < 4) hinge.add(prop(pw * 0.55 * sg));
      if (i === 2) { // a payload pod with skids, and a short tail boom behind it
        const zc = pw * 0.5 * sg, ground = -(y + 0.2);
        hinge.add(body([[-0.9, 0.04], [-0.3, 0.17], [0.9, 0.17], [1.45, 0.03]], M.white(), { y: -0.5, z: zc }));
        hinge.add(strut([0, -0.33, zc], [0, -0.05, zc], 0.04, M.grey()));
        hinge.add(box(1.6, 0.05, 0.08, M.dark(), 0, ground + 0.03, zc));
        for (const xs of [0.4, -0.4]) hinge.add(strut([xs, -0.62, zc], [xs, ground + 0.05, zc], 0.03, M.grey()));
        hinge.add(strut([-0.5, 0, zc], [-2.55, 0, zc], 0.03, M.grey()));
        hinge.add(plate([[-2.15, pw * 0.2 * sg], [-2.15, pw * 0.8 * sg], [-2.55, pw * 0.8 * sg], [-2.55, pw * 0.2 * sg]], 0.02, M.white()));
      }
      parent.add(hinge); parent = hinge;
    }
  }
  G.add(irLight(0, y + 0.25, 0, 0.06));
  candyStripe(G, [0.45, y + 0.25, -s + 0.2], [0.45, y + 0.25, s - 0.2], 0.12, 24, 0.0);
  return G;
}
// bend the wing up: `amount` 0 (flat, on the ground) to 1 (the strong upward flex of a solar wing in flight)
export function setFlex(t, amount) {
  for (const sg of [1, -1]) for (let i = 1; i < PANELS; i++) { const h = t.getObjectByName(`flex${sg}_${i}`); if (h) h.rotation.x = -sg * amount * 0.09; }
}

// ------------------------------------------------------------------------------------------------ C-26S Sleighlifter
function c26(d) {
  const G = new THREE.Group(), y = 3.4, m = M.darkgrey(), L = d.L, s = d.S / 2, x0 = L / 2, hb = 5.6;
  // blended wing body: a wide lifting fuselage merging into the outer wings
  G.add(lofted([[x0, 0.4, 0.4, 0.3, y + 2.8], [x0 - 4, 3.2, 2.6, 2.2, y + 2.8], [x0 - 12, 6.0, 3.6, 2.6, y + 2.8], [x0 - 25, 6.8, 3.4, 2.6, y + 2.8], [x0 - 36, 6.0, 2.6, 2.4, y + 2.8], [-x0 + 1, 3.6, 1.4, 1.2, y + 2.8]], oct, m));
  const k = Math.tan((28 * Math.PI) / 180), rx = x0 - 13, tipX = rx - (s - 6) * k, wy = y + hb * 0.62;
  G.add(plate(mirror([[rx + 2, 5.6], [tipX, s], [tipX - 3.2, s], [rx - 18, 6.4]]), 0.8, m, wy));
  // three turbofans on top, aft (the body hides them from below)
  for (const z of [-5, 0, 5]) {
    G.add(body([[-x0 + 6, 1.05], [-x0 + 8, 1.3], [-x0 + 14, 1.3], [-x0 + 15, 1.15]], M.grey(), { y: y + hb + 1.6, z }));
    G.add(strut([-x0 + 10, y + hb + 0.4, z], [-x0 + 10, y + hb + 1.2, z], 0.25, m));
    G.add(ellipsoid(0.05, 1.0, 1.0, M.cavity(), -x0 + 15.05, y + hb + 1.6, z, 10, 6));
  }
  // twin tails at the corners of the body
  for (const sg of [1, -1]) G.add(fin([[-x0 + 7.5, 0], [-x0 + 1, 0], [-x0 + 0.2, 7.0], [-x0 + 3.6, 7.0]], 0.35, m, { y: y + hb * 0.8, z: 6.4 * sg, cant: -0.25 * sg }));
  // wide rear ramp (setRamp lowers it)
  const rampG = new THREE.Group(); rampG.name = 'ramp'; rampG.position.set(-x0 + 5.6, y + 0.9, 0);
  rampG.add(box(6.5, 0.2, 6.2, M.dark(), -3.25, 0, 0)); rampG.rotation.z = -0.95; G.add(rampG);
  // flight-deck windows (crew 3)
  for (const sg of [-1, 0, 1]) { const w = box(0.9, 0.6, 1.1, M.glass(), x0 - 2.7, y + 4.6, 1.15 * sg); w.rotation.z = -0.6; w.rotation.x = -0.25 * sg; G.add(w); }
  // rough-field gear in sponsons (setSkis swaps in skis)
  for (const sg of [1, -1]) G.add(ellipsoid(8, 1.3, 1.2, m, -2, y + 0.6, 5.4 * sg));
  const gear = [[x0 - 5, 0, 1], [-0.5, 5.4, 2], [-4.5, 5.4, 2], [-0.5, -5.4, 2], [-4.5, -5.4, 2]];
  const wheels = new THREE.Group(); wheels.name = 'wheels';
  for (const [x, z, n] of gear) wheels.add(wheel(x, z, 0.8, M.dark(), y + 0.2, n));
  G.add(wheels);
  const skis = new THREE.Group(); skis.name = 'skis'; skis.visible = false; tag(skis, 'noFit');
  for (const [x, z] of gear) { skis.add(box(5.2, 0.25, 1.2, M.light(), x, 0.12, z)); skis.add(strut([x, 0.25, z], [x, y + 0.2, z], 0.18, M.dark())); }
  G.add(skis);
  G.add(irLight(tipX - 1.5, wy, s - 0.3), irLight(tipX - 1.5, wy, -(s - 0.3)));
  markings(G, { roundels: [[-8, wy + 0.45, 18, 5], [-8, wy + 0.45, -18, 5]], tails: [[-x0 + 3.2, y + hb * 0.8 + 2.4, 6.4 + 0.9, 1, 2.0, -0.25], [-x0 + 3.2, y + hb * 0.8 + 2.4, -6.4 - 0.9, -1, 2.0, 0.25]], number: '01' });
  for (const sg of [1, -1]) candyStripe(G, [rx + 2, wy + 0.42, 5.8 * sg], [tipX, wy + 0.42, (s - 0.3) * sg], 0.7, 20);
  return G;
}
export function setSkis(c, on) { const s = c.getObjectByName('skis'), w = c.getObjectByName('wheels'); if (s) s.visible = on; if (w) w.visible = !on; }
export function setRamp(c, down) { const r = c.getObjectByName('ramp'); if (r) r.rotation.z = down ? 0.2 : -0.95; }

// ------------------------------------------------------------------------------------------------ HH-28 Guardian
function hh28(d, rotorD) {
  const G = new THREE.Group(), y = 1.5, m = M.darkgrey(), x0 = d.L / 2, R = rotorD / 2, zN = d.S / 2 - R;
  G.add(lofted([[-x0, 0.25, 0.3, 0.2, y + 1.15], [-5, 0.7, 0.9, 0.5, y + 1.15], [-1, 1.25, 1.35, 1.1, y + 1.15], [4.5, 1.25, 1.25, 1.1, y + 1.15], [7, 0.85, 0.9, 0.8, y + 1.15], [x0, 0.15, 0.2, 0.2, y + 1.15]], oct, m));
  for (const sg of [1, -1]) { const w = box(1.6, 0.8, 0.06, M.glass(), 6.0, y + 1.75, 0.98 * sg); w.rotation.y = -0.3 * sg; G.add(w); }
  G.add(plate(mirror([[1.2, 0], [1.2, zN], [-0.9, zN], [-0.9, 0]]), 0.35, m, y + 2.5)); // high wing
  const rotors = [], nacelles = [];
  for (const sg of [1, -1]) {
    const nac = new THREE.Group(); nac.name = `nacelle${sg}`; nac.position.set(0.2, y + 2.7, zN * sg);
    const pod = cyl(0.62, 0.55, 3.0, m, 8); pod.position.y = 0.9; nac.add(pod); // 90° = helicopter mode
    const hub = new THREE.Group(); hub.position.set(0, 2.55, 0);
    for (let b = 0; b < 3; b++) { const bl = box(R, 0.06, 0.55, M.rotor()); bl.position.x = R / 2; const arm = new THREE.Group(); arm.rotation.y = (b * 2 * Math.PI) / 3; arm.add(bl); hub.add(arm); }
    const disc = new THREE.Mesh(new THREE.CircleGeometry(R, 40), M.disc()); disc.rotation.x = -Math.PI / 2; disc.name = 'disc'; hub.add(disc);
    nac.add(hub); G.add(nac); rotors.push(hub); nacelles.push(nac);
  }
  G.add(plate(mirror([[-6.6, 0], [-6.6, 2.7], [-8.3, 2.7], [-8.3, 0]]), 0.2, m, y + 1.9));
  for (const sg of [1, -1]) G.add(fin([[-6.8, 0], [-8.4, 0], [-8.7, 2.2], [-7.5, 2.2]], 0.15, m, { y: y + 2.0, z: 2.7 * sg, cant: -0.2 * sg }));
  G.add(strut([5, y + 1.7, 0.9], [9.0, y + 1.5, 0.9], 0.08, M.dark())); // refuelling probe
  G.add(box(1.8, 1.7, 0.05, M.dark(), 2.0, y + 1.25, 1.27)); // side door; rescue hoist above it
  G.add(strut([2.0, y + 2.4, 1.2], [2.0, y + 2.4, 1.9], 0.07, M.grey())); G.add(box(0.5, 0.4, 0.4, M.grey(), 2.0, y + 2.4, 1.95));
  G.add(ellipsoid(0.35, 0.35, 0.35, M.dark(), 6.6, y + 0.25, 0)); // IR sensor ball under the nose
  const hv = new THREE.Group(); hv.name = 'hivis'; hv.visible = false; tag(hv, 'noFit'); // hi-vis panels, rescue only
  for (const sg of [1, -1]) hv.add(box(3, 0.6, 0.04, M.hivis(), -2.5, y + 1.6, 1.32 * sg), box(1.2, 0.05, zN - 1.5, M.hivis(), 0.2, y + 2.7, (zN / 2 + 0.5) * sg));
  G.add(hv);
  for (const [x, z] of [[5.5, 0], [-1.5, 1.6], [-1.5, -1.6]]) G.add(wheel(x, z, 0.42, M.dark(), y + 0.1));
  G.add(irLight(-8.7, y + 4.2, 0), irLight(0.2, y + 2.6, zN + 0.7), irLight(0.2, y + 2.6, -zN - 0.7));
  markings(G, { tails: [[-7.9, y + 2.9, 2.7 + 0.25, 1, 0.6, -0.2], [-7.9, y + 2.9, -2.7 - 0.25, -1, 0.6, 0.2]], number: '01' });
  candyStripe(G, [-8, y + 2.2, 0], [6, y + 2.45, 0], 0.3, 16);
  G.userData.rotors = rotors; G.userData.nacelles = nacelles;
  return G;
}
// nacelle tilt: 90 = helicopter mode (rotors up), 0 = aeroplane mode (rotors forward)
export function setTilt(h, deg) { for (const n of h.userData.nacelles || []) n.rotation.z = -((90 - deg) * Math.PI) / 180; }
export function setRescue(h, on) { const v = h.getObjectByName('hivis'); if (v) v.visible = on; }

// ------------------------------------------------------------------------------------------------ C-27S Sugarplum
function c27(d) {
  const G = new THREE.Group(), y = 1.5, m = M.darkgrey(), x0 = d.L / 2, s = d.S / 2;
  G.add(lofted([[-x0, 0.2, 0.3, 0.2, y + 1.15], [-7, 1.0, 1.1, 1.0, y + 1.15], [5, 1.15, 1.15, 1.1, y + 1.15], [8.5, 0.85, 0.85, 0.8, y + 1.15], [x0, 0.08, 0.1, 0.1, y + 1.15]], oct, m));
  for (const sg of [1, -1]) { const w = box(1.0, 0.45, 0.06, M.glass(), 8.0, y + 1.6, 0.68 * sg); w.rotation.y = -0.5 * sg; G.add(w); }
  for (let i = 0; i < 6; i++) for (const sg of [1, -1]) G.add(box(0.3, 0.3, 0.04, M.glass(), 4.5 - i * 1.3, y + 1.55, 1.1 * sg)); // 12 seats, 6 windows a side
  G.add(plate(mirror([[1.6, 0.8], [-1.9, s], [-3.3, s], [-3.6, 0.8]]), 0.3, m, y + 0.45)); // low wing
  for (const sg of [1, -1]) { const f = plate([[-2.9, 1.2 * sg], [-3.5, (s - 0.8) * sg], [-4.4, (s - 0.8) * sg], [-4.1, 1.2 * sg]], 0.12, M.grey(), y + 0.33); f.name = 'flap'; G.add(f); } // big flaps
  for (const sg of [1, -1]) {
    G.add(body([[-8.8, 0.55], [-7.1, 0.72], [-5.2, 0.72], [-4.6, 0.6]], M.grey(), { y: y + 1.9, z: 1.75 * sg })); // rear fuselage engines
    G.add(strut([-6.5, y + 1.9, 1.75 * sg], [-6.5, y + 1.7, 0.9 * sg], 0.12, m));
  }
  G.add(fin([[-6.4, 0], [-x0 + 0.2, 0], [-x0 - 0.3, 3.1], [-8.8, 3.1]], 0.22, m, { y: y + 1.9 }));
  G.add(plate(mirror([[-8.9, 0], [-9.6, 3.6], [-10.5, 3.6], [-10.5, 0]]), 0.15, m, y + 4.95)); // T-tail
  for (const [x, z, n] of [[7.4, 0, 1], [-2.8, 1.9, 2], [-2.8, -1.9, 2]]) G.add(wheel(x, z, 0.45, M.dark(), y + 0.3, n)); // sturdy gear
  G.add(irLight(-2.6, y + 0.45, s - 0.1), irLight(-2.6, y + 0.45, -(s - 0.1)));
  markings(G, { tails: [[-9.4, y + 3.4, 0.14, 1, 0.75, 0], [-9.4, y + 3.4, -0.14, -1, 0.75, 0]], number: '01' });
  candyStripe(G, [-9, y + 2.3, 0], [8, y + 2.3, 0], 0.3, 16);
  return G;
}

// ------------------------------------------------------------------------------------------------ people, reindeer, the sleigh
const cylAt = (r, h, material, x, y) => { const c = cyl(r, r * 0.9, h, material, 8); c.position.set(x, y, 0); return c; };
function person(h) {
  const G = new THREE.Group(), k = h / 1.75;
  G.add(strut([0, 0, 0.12 * k], [0, 0.85 * k, 0.1 * k], 0.07 * k, M.dark()), strut([0, 0, -0.12 * k], [0, 0.85 * k, -0.1 * k], 0.07 * k, M.dark()));
  G.add(cylAt(0.17 * k, 0.6 * k, M.red(), 0, 1.15 * k));
  G.add(ellipsoid(0.12 * k, 0.13 * k, 0.11 * k, M.skin(), 0, 1.62 * k, 0));
  return G;
}
function elf(h) {
  const G = new THREE.Group(), k = h / 1.2;
  G.add(strut([0, 0, 0.09 * k], [0, 0.45 * k, 0.08 * k], 0.06 * k, M.red()), strut([0, 0, -0.09 * k], [0, 0.45 * k, -0.08 * k], 0.06 * k, M.red()));
  G.add(cylAt(0.16 * k, 0.4 * k, M.green(), 0, 0.65 * k));
  G.add(ellipsoid(0.1 * k, 0.11 * k, 0.1 * k, M.skin(), 0, 0.96 * k, 0));
  const hat = cyl(0.11 * k, 0.005, 0.2 * k, M.red(), 8); hat.position.set(0, 1.1 * k, 0); G.add(hat);
  return G;
}
// a reindeer whose shoulder (the top of the back) is exactly `shoulder` m up and whose body is `len` m long
function reindeer(len, shoulder, rudolph = false) {
  const G = new THREE.Group(), f = M.fur(), bodyR = shoulder * 0.2, legH = shoulder - 2 * bodyR;
  G.add(ellipsoid(len * 0.38, bodyR, bodyR * 0.8, f, 0, legH + bodyR, 0));
  for (const x of [len * 0.27, -len * 0.27]) for (const z of [0.12, -0.12]) G.add(strut([x, 0, z * shoulder], [x, legH + bodyR * 0.5, z * shoulder], 0.04 * shoulder, f));
  G.add(strut([len * 0.32, legH + bodyR * 1.4, 0], [len * 0.45, shoulder * 1.22, 0], 0.08 * shoulder, f)); // neck
  G.add(ellipsoid(0.15 * len, 0.08 * len, 0.07 * len, f, len * 0.52, shoulder * 1.24, 0)); // head
  G.add(ellipsoid(0.035 * len, 0.035 * len, 0.035 * len, rudolph ? mat(0xff2020, { emissive: 0xff2020, emissiveIntensity: 0.8 }) : M.dark(), len * 0.66, shoulder * 1.22, 0));
  for (const sg of [1, -1]) {
    const a0 = [len * 0.48, shoulder * 1.32, 0.04 * sg], a1 = [len * 0.4, shoulder * 1.72, 0.25 * sg];
    G.add(strut(a0, a1, 0.015 * len, M.antler()));
    G.add(strut([a1[0] + 0.02, a1[1] - 0.15, a1[2]], [a1[0] + 0.25, a1[1] + 0.05, a1[2] * 1.1], 0.012 * len, M.antler()));
    G.add(strut([a1[0], a1[1], a1[2]], [a1[0] - 0.2, a1[1] + 0.2, a1[2] * 1.3], 0.012 * len, M.antler()));
  }
  G.userData.shoulderY = legH + 2 * bodyR;
  return G;
}
// the original sleigh: open, wooden, gold runners; nine reindeer, four pairs and Rudolph alone in front
function sleighTeam(sc) {
  const G = new THREE.Group(), len = sc.viewer.reindeer_length_m.value, sh = sc.viewer.reindeer_shoulder_m.value;
  G.add(lofted([[-1.6, 0.75, 0.5, 0.35, 0.95], [-1.0, 0.8, 0.45, 0.35, 0.95], [0.6, 0.75, 0.2, 0.35, 0.95], [1.2, 0.6, 0.15, 0.3, 0.95]], oct, M.wood()));
  G.add(box(0.3, 0.6, 1.5, M.wood(), -1.45, 1.6, 0)); // seat back
  G.add(ellipsoid(0.7, 0.45, 0.55, M.green(), -0.3, 1.55, 0)); // the sack
  for (const sg of [1, -1]) {
    G.add(box(3.4, 0.06, 0.08, M.gold(), 0, 0.04, 0.55 * sg));
    G.add(strut([1.7, 0.04, 0.55 * sg], [2.05, 0.45, 0.55 * sg], 0.04, M.gold()));
    for (const x of [-1.1, 0.0, 1.0]) G.add(strut([x, 0.06, 0.55 * sg], [x, 0.62, 0.55 * sg], 0.035, M.gold()));
  }
  const gap = len * 1.25, x1 = 2.6 + len / 2;
  for (let p = 0; p < 4; p++) for (const sg of [1, -1]) { const r = reindeer(len, sh); r.position.set(x1 + p * gap, 0, 0.45 * sg); G.add(r); }
  const rud = reindeer(len, sh, true); rud.position.set(x1 + 4 * gap, 0, 0); G.add(rud);
  for (const sg of [1, -1]) G.add(strut([2.05, 0.7, 0.55 * sg], [x1 + 4 * gap, sh * 0.8, 0.12 * sg], 0.015, M.gold())); // traces
  G.userData.type = 'sleigh'; G.userData.team = 9;
  return G;
}

// ------------------------------------------------------------------------------------------------ fitting and the catalogue
export function measure(obj) {
  obj.updateMatrixWorld(true);
  const b = new THREE.Box3();
  const visit = (o) => {
    if (o.userData?.noFit) return;
    if (o.isMesh) { // exact: every vertex in world space
      const pos = o.geometry.attributes.position, q = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) b.expandByPoint(q.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld));
    }
    for (const c of o.children) visit(c);
  };
  visit(obj);
  return { L: b.max.x - b.min.x, H: b.max.y - b.min.y, S: b.max.z - b.min.z, box: b };
}
// scale the model so its bounding box is exactly L x H x S, nose to +x, sitting on y = 0, centred in x and z
export function fitTo(obj, L, S, H) {
  const m = measure(obj);
  const g = new THREE.Group();
  g.add(obj);
  obj.scale.set(L / m.L, H / m.H, S / m.S);
  const m2 = measure(g);
  obj.position.set(-(m2.box.min.x + m2.box.max.x) / 2, -m2.box.min.y, -(m2.box.min.z + m2.box.max.z) / 2);
  g.userData = obj.userData;
  g.userData.built = { L: m.L, S: m.S, H: m.H }; // the size as designed, before the fit (the comparison list uses it)
  return g;
}

export const TYPES = ['sr72s', 'kc25', 'e25', 'rq24', 'tinsel', 'c26', 'hh28', 'c27'];
const BUILD = { sr72s, kc25, e25, rq24, tinsel, c26, c27 };

export function dims(sc, type) {
  const d = sc.viewer[type];
  return { L: d.length_m.value, S: d.span_m.value, H: d.height_m.value, rotor: d.rotor_m?.value };
}
export function buildAircraft(sc, type, num) {
  const d = dims(sc, type);
  const raw = type === 'hh28' ? hh28(d, d.rotor ?? 11.5) : BUILD[type](d, num);
  const g = fitTo(raw, d.L, d.S, d.H);
  g.userData.type = type;
  return g;
}
export function buildPerson(sc) { const g = person(sc.viewer.person_height_m.value); g.userData.type = 'person'; return g; }
export function buildElf(sc) { const g = elf(sc.viewer.elf_height_m.value); g.userData.type = 'elf'; return g; }
export function buildReindeer(sc, rudolph = false) {
  const g = reindeer(sc.viewer.reindeer_length_m.value, sc.viewer.reindeer_shoulder_m.value, rudolph);
  g.userData.type = 'reindeer';
  return g;
}
export const buildSleigh = (sc) => sleighTeam(sc);
// UV goggles: show or hide the candy-cane stripes
export function setUV(obj, on) { obj.traverse((o) => { if (o.userData?.uv) o.visible = on; }); }
// NVG: IR lights glow only with goggles on (`level` 0..1 lets the caller blink them)
export function setIR(obj, on, level = 1) { obj.traverse((o) => { if (o.userData?.ir && o.material) o.material.emissiveIntensity = on ? 7 * level : 0; }); }

// ------------------------------------------------------------------------------------------------ 1980s rendering
// Hidden-line wireframe, as on 1980s vector and early raster 3D: every face is drawn black (it hides what is behind),
// its edges are drawn as lines in the EGA colour of the part. Markings, UV stripes and IR lights keep their materials.
const EGA_LINE = [ // [sRGB of a part's material] -> EGA line colour
  [0x15171c, 0xffffff], [0x6f747c, 0xaaaaaa], [0x141a2b, 0x55ffff], [0x3a3f47, 0xaaaaaa], [0x8d949e, 0xaaaaaa], [0xbfc5cd, 0xffffff],
  [0xeef0f3, 0xffffff], [0x202328, 0x555555], [0x050607, 0x555555], [0x10202e, 0x00aaaa], [0xc8102e, 0xff5555], [0xff6a00, 0xffff55],
  [0x1f7a3a, 0x55ff55], [0x15224a, 0x5555ff], [0x7a5536, 0xaa5500], [0xd9c7a3, 0xffff55], [0xe0b394, 0xff5555], [0x7b1e1e, 0xaa0000],
  [0xc9a227, 0xffff55], [0x30343a, 0x555555], [0x9aa4ad, 0x555555],
];
const lineFor = (hex) => { let best = 0xffffff, bd = Infinity; for (const [m, l] of EGA_LINE) { const d = Math.abs(((m >> 16) & 255) - ((hex >> 16) & 255)) + Math.abs(((m >> 8) & 255) - ((hex >> 8) & 255)) + Math.abs((m & 255) - (hex & 255)); if (d < bd) { bd = d; best = l; } } return best; };
const FILL = new THREE.MeshBasicMaterial({ color: 0x000000, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
export function toWire(obj, { threshold = 24, fill = FILL } = {}) {
  const meshes = [];
  obj.traverse((o) => { if (o.isMesh && !o.userData.wired) meshes.push(o); });
  for (const m of meshes) {
    let p = m, keep = false;
    while (p) { if (p.userData?.ir || p.userData?.uv || (p.userData?.noFit && p !== obj && !p.userData?.boomPart)) keep = true; p = p.parent; }
    if (keep || m.material?.map) continue; // decals, stripes, IR lenses
    const src = m.material, col = src?.color ? src.color.getHex() : 0xffffff;
    const transparent = src?.transparent && src.opacity < 0.5; // rotor discs: lines only
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, threshold), new THREE.LineBasicMaterial({ color: lineFor(col) }));
    lines.userData.wired = true; lines.raycast = () => {};
    m.add(lines);
    m.material = transparent ? new THREE.MeshBasicMaterial({ visible: false }) : fill;
    m.userData.wired = true;
  }
  return obj;
}
